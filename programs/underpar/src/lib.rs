pub mod error;
pub mod events;
pub mod instructions;
pub mod mint;
pub mod par;
pub mod state;

use anchor_lang::prelude::*;

pub use instructions::*;

declare_id!("BjsP6MNoKKJRx21pdukSMpExKLm1923vGLwnDeeMvYhj");

#[program]
pub mod underpar {
    use super::*;

    /// Escrows `give_amount` of the give mint and rests an order at `par_bps`:
    /// scaled UI units of the get mint asked per scaled UI unit given, times 10,000.
    pub fn place(ctx: Context<Place>, id: u64, give_amount: u64, par_bps: u32, expires_at: i64) -> Result<()> {
        handle_place(ctx, id, give_amount, par_bps, expires_at)
    }

    /// Takes `give_amount` out of the vault and pays the maker its par value at the order's price.
    pub fn fill(ctx: Context<Fill>, give_amount: u64, max_pay: u64) -> Result<()> {
        handle_fill(ctx, give_amount, max_pay)
    }

    /// Returns what is left in the vault to the maker and closes the order.
    pub fn cancel(ctx: Context<Cancel>) -> Result<()> {
        handle_cancel(ctx)
    }
}
