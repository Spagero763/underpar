use {
    super::VaultAccounts,
    crate::{
        error::UnderparError,
        events::Filled,
        mint::MintTerms,
        par,
        state::{Order, ORDER_SEED, VAULT_SEED},
    },
    anchor_lang::prelude::*,
    anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked},
};

#[derive(Accounts)]
pub struct Fill<'info> {
    pub taker: Signer<'info>,
    /// CHECK: bound to the order by `has_one`; receives the rent when the order closes
    #[account(mut)]
    pub maker: UncheckedAccount<'info>,
    #[account(mut, has_one = maker, has_one = give_mint, has_one = get_mint)]
    pub order: Account<'info, Order>,
    #[account(mut, seeds = [VAULT_SEED, order.key().as_ref()], bump = order.vault_bump)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, mint::token_program = give_token_program)]
    pub give_mint: InterfaceAccount<'info, Mint>,
    #[account(mint::token_program = get_token_program)]
    pub get_mint: InterfaceAccount<'info, Mint>,
    #[account(mut, token::mint = give_mint, token::token_program = give_token_program)]
    pub taker_give_account: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, token::mint = get_mint, token::token_program = get_token_program)]
    pub taker_get_account: InterfaceAccount<'info, TokenAccount>,
    #[account(
        mut,
        associated_token::mint = get_mint,
        associated_token::authority = maker,
        associated_token::token_program = get_token_program
    )]
    pub maker_get_account: InterfaceAccount<'info, TokenAccount>,
    pub give_token_program: Interface<'info, TokenInterface>,
    pub get_token_program: Interface<'info, TokenInterface>,
}

pub fn handle_fill(ctx: Context<Fill>, give_amount: u64, max_pay: u64) -> Result<()> {
    let a = ctx.accounts;
    let clock = Clock::get()?;
    require!(give_amount > 0, UnderparError::ZeroAmount);
    require!(a.order.expires_at == 0 || clock.unix_timestamp < a.order.expires_at, UnderparError::OrderExpired);
    require!(give_amount <= a.vault.amount, UnderparError::ExceedsRemaining);

    let give = MintTerms::read(&a.give_mint.to_account_info(), &clock)?;
    let get = MintTerms::read(&a.get_mint.to_account_info(), &clock)?;
    let due = par::due(give_amount, a.order.par_bps, &give.side, &get.side).ok_or(UnderparError::MathOverflow)?;
    let pay = get.gross_for(due)?;
    require!(pay <= max_pay, UnderparError::PayAboveMax);

    let before = a.maker_get_account.amount;
    token_interface::transfer_checked(
        CpiContext::new(
            a.get_token_program.key(),
            TransferChecked {
                from: a.taker_get_account.to_account_info(),
                mint: a.get_mint.to_account_info(),
                to: a.maker_get_account.to_account_info(),
                authority: a.taker.to_account_info(),
            },
        ),
        pay,
        get.side.decimals,
    )?;
    a.maker_get_account.reload()?;
    let received = a.maker_get_account.amount.saturating_sub(before);
    require!(received >= due, UnderparError::MakerUnderpaid);

    let id = a.order.id.to_le_bytes();
    let vault = VaultAccounts {
        vault: &a.vault.to_account_info(),
        mint: &a.give_mint.to_account_info(),
        order: &a.order.to_account_info(),
        token_program: &a.give_token_program.to_account_info(),
        signer: &[ORDER_SEED, a.maker.key.as_ref(), &id, &[a.order.bump]],
    };
    vault.send(&a.taker_give_account.to_account_info(), give_amount, give.side.decimals)?;

    a.vault.reload()?;
    a.order.give_remaining = a.vault.amount;
    if a.order.give_remaining == 0 {
        vault.close(&a.maker)?;
        a.order.close(a.maker.to_account_info())?;
    }

    emit!(Filled {
        order: a.order.key(),
        maker: a.maker.key(),
        taker: a.taker.key(),
        give_mint: a.give_mint.key(),
        get_mint: a.get_mint.key(),
        give_amount,
        paid: pay,
        received,
        give_remaining: a.order.give_remaining,
    });
    Ok(())
}
