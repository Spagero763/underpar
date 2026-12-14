use {
    super::VaultAccounts,
    crate::{
        events::Cancelled,
        state::{Order, ORDER_SEED, VAULT_SEED},
    },
    anchor_lang::prelude::*,
    anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface},
};

#[derive(Accounts)]
pub struct Cancel<'info> {
    #[account(mut)]
    pub maker: Signer<'info>,
    #[account(mut, has_one = maker, has_one = give_mint, close = maker)]
    pub order: Account<'info, Order>,
    #[account(mut, seeds = [VAULT_SEED, order.key().as_ref()], bump = order.vault_bump)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, mint::token_program = give_token_program)]
    pub give_mint: InterfaceAccount<'info, Mint>,
    #[account(mut, token::mint = give_mint, token::token_program = give_token_program)]
    pub maker_give_account: InterfaceAccount<'info, TokenAccount>,
    pub give_token_program: Interface<'info, TokenInterface>,
}

pub fn handle_cancel(ctx: Context<Cancel>) -> Result<()> {
    let a = ctx.accounts;
    let id = a.order.id.to_le_bytes();
    let vault = VaultAccounts {
        vault: &a.vault.to_account_info(),
        mint: &a.give_mint.to_account_info(),
        order: &a.order.to_account_info(),
        token_program: &a.give_token_program.to_account_info(),
        signer: &[ORDER_SEED, a.maker.key.as_ref(), &id, &[a.order.bump]],
    };

    // an empty vault still closes while the mint is paused or the vault was drained by the issuer
    let returned = a.vault.amount;
    if returned > 0 {
        vault.send(&a.maker_give_account.to_account_info(), returned, a.give_mint.decimals)?;
    }
    vault.close(&a.maker.to_account_info())?;

    emit!(Cancelled { order: a.order.key(), maker: a.maker.key(), returned });
    Ok(())
}
