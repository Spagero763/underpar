use {
    crate::{
        error::UnderparError,
        events::Placed,
        mint::MintTerms,
        state::{Order, ORDER_SEED, VAULT_SEED},
    },
    anchor_lang::prelude::*,
    anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked},
};

#[derive(Accounts)]
#[instruction(id: u64)]
pub struct Place<'info> {
    #[account(mut)]
    pub maker: Signer<'info>,
    #[account(
        init,
        payer = maker,
        space = 8 + Order::INIT_SPACE,
        seeds = [ORDER_SEED, maker.key().as_ref(), &id.to_le_bytes()],
        bump
    )]
    pub order: Account<'info, Order>,
    #[account(
        init,
        payer = maker,
        seeds = [VAULT_SEED, order.key().as_ref()],
        bump,
        token::mint = give_mint,
        token::authority = order,
        token::token_program = give_token_program
    )]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mint::token_program = give_token_program)]
    pub give_mint: InterfaceAccount<'info, Mint>,
    pub get_mint: InterfaceAccount<'info, Mint>,
    #[account(mut, token::mint = give_mint, token::token_program = give_token_program)]
    pub maker_give_account: InterfaceAccount<'info, TokenAccount>,
    pub give_token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

pub fn handle_place(ctx: Context<Place>, id: u64, give_amount: u64, par_bps: u32, expires_at: i64) -> Result<()> {
    let a = ctx.accounts;
    require!(give_amount > 0, UnderparError::ZeroAmount);
    require!(par_bps > 0, UnderparError::ZeroPrice);
    require_keys_neq!(a.give_mint.key(), a.get_mint.key(), UnderparError::SameMint);

    let clock = Clock::get()?;
    require!(expires_at == 0 || expires_at > clock.unix_timestamp, UnderparError::ExpiryInPast);

    MintTerms::read(&a.give_mint.to_account_info(), &clock)?;
    MintTerms::read(&a.get_mint.to_account_info(), &clock)?;

    token_interface::transfer_checked(
        CpiContext::new(
            a.give_token_program.key(),
            TransferChecked {
                from: a.maker_give_account.to_account_info(),
                mint: a.give_mint.to_account_info(),
                to: a.vault.to_account_info(),
                authority: a.maker.to_account_info(),
            },
        ),
        give_amount,
        a.give_mint.decimals,
    )?;

    // the vault was created empty above, so its balance is what arrived after any transfer fee
    a.vault.reload()?;
    let escrowed = a.vault.amount;
    require!(escrowed > 0, UnderparError::ZeroAmount);

    a.order.set_inner(Order {
        maker: a.maker.key(),
        give_mint: a.give_mint.key(),
        get_mint: a.get_mint.key(),
        id,
        give_remaining: escrowed,
        expires_at,
        par_bps,
        bump: ctx.bumps.order,
        vault_bump: ctx.bumps.vault,
    });

    emit!(Placed {
        order: a.order.key(),
        maker: a.maker.key(),
        give_mint: a.give_mint.key(),
        get_mint: a.get_mint.key(),
        id,
        give_amount: escrowed,
        par_bps,
        expires_at,
    });
    Ok(())
}
