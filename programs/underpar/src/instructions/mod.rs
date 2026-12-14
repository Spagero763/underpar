pub mod cancel;
pub mod fill;
pub mod place;

pub use {cancel::*, fill::*, place::*};

use {
    anchor_lang::{prelude::*, solana_program::program::invoke},
    anchor_spl::{
        token_2022::spl_token_2022::{
            extension::{
                transfer_fee::{instruction::harvest_withheld_tokens_to_mint, TransferFeeAmount},
                BaseStateWithExtensions, StateWithExtensions,
            },
            state::Account as TokenState,
        },
        token_interface::{self, CloseAccount, TransferChecked},
    },
};

/// The accounts that move tokens out of a vault and close it.
pub(crate) struct VaultAccounts<'a, 'info> {
    pub vault: &'a AccountInfo<'info>,
    pub mint: &'a AccountInfo<'info>,
    pub order: &'a AccountInfo<'info>,
    pub token_program: &'a AccountInfo<'info>,
    pub signer: &'a [&'a [u8]],
}

impl<'info> VaultAccounts<'_, 'info> {
    pub fn send(&self, to: &AccountInfo<'info>, amount: u64, decimals: u8) -> Result<()> {
        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                self.token_program.key(),
                TransferChecked {
                    from: self.vault.clone(),
                    mint: self.mint.clone(),
                    to: to.clone(),
                    authority: self.order.clone(),
                },
                &[self.signer],
            ),
            amount,
            decimals,
        )
    }

    pub fn close(&self, rent_to: &AccountInfo<'info>) -> Result<()> {
        // Token-2022 will not close an account that still holds withheld transfer fees
        if self.withheld()? > 0 {
            let harvest = harvest_withheld_tokens_to_mint(self.token_program.key, self.mint.key, &[self.vault.key])?;
            invoke(&harvest, &[self.mint.clone(), self.vault.clone()])?;
        }
        token_interface::close_account(CpiContext::new_with_signer(
            self.token_program.key(),
            CloseAccount { account: self.vault.clone(), destination: rent_to.clone(), authority: self.order.clone() },
            &[self.signer],
        ))
    }

    fn withheld(&self) -> Result<u64> {
        let data = self.vault.try_borrow_data()?;
        let state = StateWithExtensions::<TokenState>::unpack(&data)?;
        Ok(state.get_extension::<TransferFeeAmount>().map(|fees| u64::from(fees.withheld_amount)).unwrap_or(0))
    }
}
