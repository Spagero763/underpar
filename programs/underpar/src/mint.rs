use {
    crate::{
        error::UnderparError,
        par::{Multiplier, Side},
    },
    anchor_lang::prelude::*,
    anchor_spl::token_2022::spl_token_2022::{
        extension::{
            interest_bearing_mint::InterestBearingConfig,
            scaled_ui_amount::ScaledUiAmountConfig,
            transfer_fee::{TransferFee, TransferFeeConfig},
            transfer_hook::TransferHook,
            BaseStateWithExtensions, StateWithExtensions,
        },
        state::Mint,
    },
};

/// A mint's terms as they stand at this slot.
pub struct MintTerms {
    pub side: Side,
    /// The transfer fee in force this epoch, if the mint charges one.
    pub fee: Option<TransferFee>,
}

impl MintTerms {
    pub fn read(mint: &AccountInfo, clock: &Clock) -> Result<Self> {
        let data = mint.try_borrow_data()?;
        let state = StateWithExtensions::<Mint>::unpack(&data)?;

        if let Ok(hook) = state.get_extension::<TransferHook>() {
            require!(Option::<Pubkey>::from(hook.program_id).is_none(), UnderparError::TransferHookSet);
        }
        require!(state.get_extension::<InterestBearingConfig>().is_err(), UnderparError::InterestBearingMint);

        let multiplier = match state.get_extension::<ScaledUiAmountConfig>() {
            Ok(config) => {
                // the same switch Token-2022 makes when it converts amounts
                let current = if clock.unix_timestamp >= i64::from(config.new_multiplier_effective_timestamp) {
                    config.new_multiplier
                } else {
                    config.multiplier
                };
                Multiplier::from_f64_bits(u64::from_le_bytes(current.0)).ok_or(UnderparError::BadMultiplier)?
            }
            Err(_) => Multiplier::ONE,
        };
        let fee = state.get_extension::<TransferFeeConfig>().ok().map(|config| *config.get_epoch_fee(clock.epoch));

        Ok(Self { side: Side { decimals: state.base.decimals, multiplier }, fee })
    }

    /// What must be sent for `net` to arrive.
    pub fn gross_for(&self, net: u64) -> Result<u64> {
        match &self.fee {
            Some(fee) => Ok(fee.calculate_pre_fee_amount(net).ok_or(UnderparError::MathOverflow)?),
            None => Ok(net),
        }
    }
}
