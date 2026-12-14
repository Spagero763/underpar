mod common;

use {
    common::*,
    underpar::{
        error::UnderparError,
        events::{Cancelled, Filled, Placed},
    },
};

/// A maker holding ten Anthropic share-equivalents and a taker holding a hundred ANT.
fn anthropic_market() -> (World, anchor_lang::prelude::Pubkey, anchor_lang::prelude::Pubkey) {
    let mut w = World::new();
    let (maker, taker) = (w.wallet(), w.wallet());
    w.fund(&maker, &ANTHROPIC, 10 * LOCKED_SHARE);
    w.fund(&taker, &ANT, 100 * PUBLIC_SHARE);
    (w, maker, taker)
}

#[test]
fn the_fixtures_are_the_mints_as_read_on_mainnet() {
    let w = World::new();
    assert_eq!(MINTS.map(|mint| w.token_program(&mint)), [TOKEN_2022; 4]);
    assert_eq!(MINTS.map(|mint| w.decimals(&mint)), [9, 9, 6, 6]);
    assert_eq!(MINTS.map(|mint| w.multiplier(&mint)), [10.0, 5.0, 1.0, 1.0]);
    assert_eq!(MINTS.map(|mint| w.fee_on(&mint, 10_000)), [100, 100, 0, 0]);
}

#[test]
fn a_vault_opens_for_each_real_mint_and_closes_again() {
    // base account, account type byte, then one header and body per extension the mint asks for:
    // withheld fees (8), the transfer hook flag (1) and the pausable marker (0)
    let locked = 165 + 1 + (4 + 8) + (4 + 1) + 4;
    let public = 165 + 1 + (4 + 1) + 4;
    let pairs = [(ANTHROPIC, ANT, locked), (SPACEX, SPCX, locked), (ANT, ANTHROPIC, public), (SPCX, SPACEX, public)];

    for (give_mint, get_mint, vault_size) in pairs {
        let mut w = World::new();
        let maker = w.wallet();
        w.fund(&maker, &give_mint, 1_000_000_000);
        let before = w.lamports(&maker);

        let order = w.place(maker, give_mint, get_mint, 1_000_000_000, 9_700, 0).unwrap();
        let vault = w.svm.get_account(&order.vault).unwrap();
        assert_eq!(vault.owner, TOKEN_2022);
        assert_eq!(vault.data.len(), vault_size);
        let order_rent =
            w.svm.minimum_balance_for_rent_exemption(8 + <underpar::state::Order as anchor_lang::Space>::INIT_SPACE);
        let vault_rent = w.svm.minimum_balance_for_rent_exemption(vault_size);
        assert_eq!(w.lamports(&maker), before - order_rent - vault_rent);

        w.cancel(&order).unwrap();
        assert!(!w.exists(&order.vault) && !w.exists(&order.address));
        assert_eq!(w.lamports(&maker), before);
    }
}

#[test]
fn place_records_what_reached_the_vault_after_the_fee() {
    let (mut w, maker, _) = anthropic_market();
    let sent = 10 * LOCKED_SHARE;
    let order = w.place(maker, ANTHROPIC, ANT, sent, 9_700, 0).unwrap();

    // one percent is withheld inside the vault account, outside its balance
    assert_eq!(w.balance(&order.vault), 990_000_000);
    assert_eq!(w.withheld(&order.vault), 10_000_000);
    assert_eq!(w.held(&maker, &ANTHROPIC), 0);

    let stored = w.order(&order.address).unwrap();
    assert_eq!(stored.maker, maker);
    assert_eq!((stored.give_mint, stored.get_mint), (ANTHROPIC, ANT));
    assert_eq!(stored.give_remaining, 990_000_000);
    assert_eq!((stored.par_bps, stored.expires_at), (9_700, 0));

    let placed: Placed = w.event();
    assert_eq!((placed.order, placed.maker, placed.id), (order.address, maker, stored.id));
    assert_eq!((placed.give_mint, placed.get_mint), (ANTHROPIC, ANT));
    assert_eq!((placed.give_amount, placed.par_bps, placed.expires_at), (990_000_000, 9_700, 0));
}

#[test]
fn a_full_fill_pays_the_maker_and_closes_the_order() {
    let (mut w, maker, taker) = anthropic_market();
    let maker_lamports = w.lamports(&maker);
    let harvested_before = mint_withheld(&w, &ANTHROPIC);
    let order = w.place(maker, ANTHROPIC, ANT, 10 * LOCKED_SHARE, 9_700, 0).unwrap();

    // 9.9 share-equivalents at 0.97 of a share each
    let due = w.due(&order, 990_000_000);
    assert_eq!(due, 9_603_000);
    w.fill(taker, &order, 990_000_000, due).unwrap();

    assert_eq!(w.held(&maker, &ANT), 9_603_000);
    assert_eq!(w.held(&taker, &ANT), 100 * PUBLIC_SHARE - 9_603_000);
    // the taker's side of the transfer carries the mint's fee, as any transfer of this token does
    assert_eq!(w.held(&taker, &ANTHROPIC), 990_000_000 - 9_900_000);
    assert_eq!(w.withheld(&w.ata(&taker, &ANTHROPIC)), 9_900_000);

    assert!(!w.exists(&order.vault) && !w.exists(&order.address));
    // the maker opened no account of its own, so every lamport of rent is back
    assert_eq!(w.lamports(&maker), maker_lamports);
    // the fee withheld in the vault went to the mint, where the issuer collects it
    assert_eq!(mint_withheld(&w, &ANTHROPIC), harvested_before + 10_000_000);

    let filled: Filled = w.event();
    assert_eq!((filled.order, filled.maker, filled.taker), (order.address, maker, taker));
    assert_eq!((filled.give_mint, filled.get_mint), (ANTHROPIC, ANT));
    assert_eq!((filled.give_amount, filled.paid, filled.received, filled.give_remaining), (990_000_000, due, due, 0));
}

#[test]
fn partial_fills_leave_the_rest_resting() {
    let (mut w, maker, taker) = anthropic_market();
    let order = w.place(maker, ANTHROPIC, ANT, 10 * LOCKED_SHARE, 9_700, 0).unwrap();

    let mut remaining = 990_000_000;
    let mut paid = 0;
    for piece in [LOCKED_SHARE, 3, 333_333_333] {
        let due = w.due(&order, piece);
        w.fill(taker, &order, piece, due).unwrap();
        remaining -= piece;
        paid += due;
        assert_eq!(w.balance(&order.vault), remaining);
        assert_eq!(w.order(&order.address).unwrap().give_remaining, remaining);
        assert_eq!(w.held(&maker, &ANT), paid);
        assert_eq!(w.event::<Filled>().give_remaining, remaining);
    }

    let due = w.due(&order, remaining);
    w.fill(taker, &order, remaining, due).unwrap();
    assert!(!w.exists(&order.vault) && !w.exists(&order.address));
    // four fills each rounded up by less than one unit
    let whole = w.due(&order, 990_000_000);
    assert!(paid + due >= whole && paid + due <= whole + 4);
}

#[test]
fn one_spacex_share_at_83_percent_of_par() {
    let mut w = World::new();
    let (maker, taker) = (w.wallet(), w.wallet());
    // 0.2 token at multiplier 5 is one share-equivalent; send enough for one to arrive after the fee
    let sent = w.fee(&SPACEX).unwrap().calculate_pre_fee_amount(200_000_000).unwrap();
    w.fund(&maker, &SPACEX, sent);
    w.fund(&taker, &SPCX, PUBLIC_SHARE);

    let order = w.place(maker, SPACEX, SPCX, sent, 8_300, 0).unwrap();
    assert_eq!(w.balance(&order.vault), 200_000_000);
    w.fill(taker, &order, 200_000_000, 830_000).unwrap();
    assert_eq!(w.held(&maker, &SPCX), 830_000);
    assert_eq!(w.held(&taker, &SPCX), PUBLIC_SHARE - 830_000);
}

#[test]
fn a_bid_escrows_the_public_share_and_is_paid_net_of_the_fee() {
    let mut w = World::new();
    let (maker, taker) = (w.wallet(), w.wallet());
    w.fund(&maker, &ANT, 2 * PUBLIC_SHARE);
    w.fund(&taker, &ANTHROPIC, 10 * LOCKED_SHARE);

    // two shares bidding 1.5 share-equivalents each: 0.667 of a share per share-equivalent
    let order = w.place(maker, ANT, ANTHROPIC, 2 * PUBLIC_SHARE, 15_000, 0).unwrap();
    assert_eq!(w.balance(&order.vault), 2 * PUBLIC_SHARE);
    assert_eq!(w.withheld(&order.vault), 0);

    let due = w.due(&order, PUBLIC_SHARE);
    assert_eq!(due, 150_000_000);
    let pay = w.pay_for(&order, due);
    assert_eq!(pay, 151_515_152);

    w.fill(taker, &order, PUBLIC_SHARE, pay).unwrap();
    // the maker's balance rose by exactly what the order asks, the fee came out of the taker
    assert_eq!(w.held(&maker, &ANTHROPIC), due);
    assert_eq!(w.withheld(&w.ata(&maker, &ANTHROPIC)), pay - due);
    assert_eq!(w.held(&taker, &ANTHROPIC), 10 * LOCKED_SHARE - pay);
    assert_eq!(w.held(&taker, &ANT), PUBLIC_SHARE);

    let filled: Filled = w.event();
    assert_eq!((filled.paid, filled.received, filled.give_remaining), (pay, due, PUBLIC_SHARE));
}

#[test]
fn max_pay_caps_what_the_taker_sends() {
    let (mut w, maker, taker) = anthropic_market();
    let order = w.place(maker, ANTHROPIC, ANT, 10 * LOCKED_SHARE, 9_700, 0).unwrap();
    let due = w.due(&order, LOCKED_SHARE);

    refused(w.fill(taker, &order, LOCKED_SHARE, due - 1), UnderparError::PayAboveMax);
    assert_eq!(w.held(&taker, &ANT), 100 * PUBLIC_SHARE);
    w.fill(taker, &order, LOCKED_SHARE, due).unwrap();

    // the cap is on what leaves the taker, so with a fee on the way it has to cover the fee too
    let bidder = w.wallet();
    w.fund(&bidder, &ANT, PUBLIC_SHARE);
    w.fund(&taker, &ANTHROPIC, 10 * LOCKED_SHARE);
    let bid = w.place(bidder, ANT, ANTHROPIC, PUBLIC_SHARE, 15_000, 0).unwrap();
    let due = w.due(&bid, PUBLIC_SHARE);
    refused(w.fill(taker, &bid, PUBLIC_SHARE, due), UnderparError::PayAboveMax);
    let pay = w.pay_for(&bid, due);
    refused(w.fill(taker, &bid, PUBLIC_SHARE, pay - 1), UnderparError::PayAboveMax);
    w.fill(taker, &bid, PUBLIC_SHARE, pay).unwrap();
}

#[test]
fn cancel_returns_what_is_left_and_the_rent() {
    let (mut w, maker, taker) = anthropic_market();
    let before = w.lamports(&maker);
    let order = w.place(maker, ANTHROPIC, ANT, 10 * LOCKED_SHARE, 9_700, 0).unwrap();
    let due = w.due(&order, 90_000_000);
    w.fill(taker, &order, 90_000_000, due).unwrap();

    w.cancel(&order).unwrap();
    assert!(!w.exists(&order.vault) && !w.exists(&order.address));
    // 900,000,000 leaves the vault and the mint keeps one percent of it again on the way back
    assert_eq!(w.held(&maker, &ANTHROPIC), 891_000_000);
    assert_eq!(w.lamports(&maker), before);

    let cancelled: Cancelled = w.event();
    assert_eq!((cancelled.order, cancelled.maker, cancelled.returned), (order.address, maker, 900_000_000));
}

#[test]
fn token_2022_keeps_an_account_with_withheld_fees_open_until_they_are_harvested() {
    use anchor_spl::token_2022::spl_token_2022::{
        error::TokenError,
        extension::transfer_fee::instruction::harvest_withheld_tokens_to_mint,
        instruction::{close_account, transfer_checked},
    };
    let (mut w, maker, taker) = anthropic_market();
    let order = w.place(maker, ANTHROPIC, ANT, 10 * LOCKED_SHARE, 9_700, 0).unwrap();
    w.fill(taker, &order, 990_000_000, u64::MAX).unwrap();

    // the taker's account now stands where a vault stands after a deposit: emptied, with a fee still inside
    let account = w.ata(&taker, &ANTHROPIC);
    let elsewhere = w.open(&maker, &ANTHROPIC);
    let all = w.balance(&account);
    w.send(&[transfer_checked(&TOKEN_2022, &account, &ANTHROPIC, &elsewhere, &taker, &[], all, 9).unwrap()]).unwrap();
    assert_eq!((w.balance(&account), w.withheld(&account)), (0, 9_900_000));

    let close = close_account(&TOKEN_2022, &account, &taker, &taker, &[]).unwrap();
    refused_by_token(w.send(std::slice::from_ref(&close)), TOKEN_2022, TokenError::AccountHasWithheldTransferFees);

    // anyone may move the fee to the mint, which is what fill and cancel do before closing a vault
    w.send(&[harvest_withheld_tokens_to_mint(&TOKEN_2022, &ANTHROPIC, &[&account]).unwrap()]).unwrap();
    w.send(&[close]).unwrap();
    assert!(!w.exists(&account));
}

#[test]
fn an_order_of_classic_spl_tokens_works_the_same() {
    let mut w = World::new();
    let (maker, taker) = (w.wallet(), w.wallet());
    let give_mint = w.new_mint(TOKEN, 9, None);
    let get_mint = w.new_mint(TOKEN, 6, None);
    w.fund(&maker, &give_mint, 5_000_000_000);
    w.fund(&taker, &get_mint, 10_000_000);
    let before = w.lamports(&maker);

    let order = w.place(maker, give_mint, get_mint, 5_000_000_000, 12_500, 0).unwrap();
    assert_eq!(w.svm.get_account(&order.vault).unwrap().data.len(), 165);
    assert_eq!(w.balance(&order.vault), 5_000_000_000);

    // five tokens at 1.25 each
    w.fill(taker, &order, 2_000_000_000, 2_500_000).unwrap();
    w.fill(taker, &order, 3_000_000_000, 3_750_000).unwrap();
    assert_eq!(w.held(&maker, &get_mint), 6_250_000);
    assert_eq!(w.held(&taker, &give_mint), 5_000_000_000);
    assert!(!w.exists(&order.vault) && !w.exists(&order.address));
    // the fills opened the maker's receiving account at the payer's cost, not the maker's
    assert_eq!(w.lamports(&maker), before);
}

#[test]
fn a_classic_mint_trades_against_a_token_2022_mint() {
    let mut w = World::new();
    let (maker, taker) = (w.wallet(), w.wallet());
    let dollars = w.new_mint(TOKEN, 6, None);
    w.fund(&maker, &dollars, 1_000_000_000);
    w.fund(&taker, &ANTHROPIC, 100 * LOCKED_SHARE);

    // 1,000 units bidding 0.02 share-equivalents per unit
    let order = w.place(maker, dollars, ANTHROPIC, 1_000_000_000, 200, 0).unwrap();
    let due = w.due(&order, 1_000_000_000);
    assert_eq!(due, 20 * LOCKED_SHARE);
    let pay = w.pay_for(&order, due);
    w.fill(taker, &order, 1_000_000_000, pay).unwrap();
    assert_eq!(w.held(&maker, &ANTHROPIC), due);
    assert_eq!(w.held(&taker, &dollars), 1_000_000_000);
}

#[test]
fn compute_units_on_the_real_mints() {
    let (mut w, maker, taker) = anthropic_market();
    w.fund(&maker, &ANT, 10 * PUBLIC_SHARE);
    w.fund(&taker, &ANTHROPIC, 100 * LOCKED_SHARE);
    let mut report = Vec::new();
    let mut note = |name: &str, units: u64| {
        // every instruction has to fit the 200,000 units a transaction gets without asking for more
        assert!(units < 200_000, "{name} used {units}");
        report.push(format!("{name}: {units}"));
    };

    let ask = w.place(maker, ANTHROPIC, ANT, 5 * LOCKED_SHARE, 9_700, 0).unwrap();
    note("place, locked token for public share", w.units);
    w.fill(taker, &ask, LOCKED_SHARE, u64::MAX).unwrap();
    note("fill, partial", w.units);
    w.fill(taker, &ask, 395_000_000, u64::MAX).unwrap();
    note("fill, last one, harvests the fee and closes", w.units);

    let ask = w.place(maker, ANTHROPIC, ANT, 5 * LOCKED_SHARE, 9_700, 0).unwrap();
    w.cancel(&ask).unwrap();
    note("cancel, harvests the fee and closes", w.units);

    let bid = w.place(maker, ANT, ANTHROPIC, 2 * PUBLIC_SHARE, 15_000, 0).unwrap();
    note("place, public share for locked token", w.units);
    w.fill(taker, &bid, PUBLIC_SHARE, u64::MAX).unwrap();
    note("fill of a bid, partial, taker pays the fee", w.units);
    w.fill(taker, &bid, PUBLIC_SHARE, u64::MAX).unwrap();
    note("fill of a bid, last one, closes", w.units);
    let bid = w.place(maker, ANT, ANTHROPIC, 2 * PUBLIC_SHARE, 15_000, 0).unwrap();
    w.cancel(&bid).unwrap();
    note("cancel of a bid", w.units);

    println!("compute units\n  {}", report.join("\n  "));
}

fn mint_withheld(w: &World, mint: &anchor_lang::prelude::Pubkey) -> u64 {
    use anchor_spl::token_2022::spl_token_2022::{
        extension::{transfer_fee::TransferFeeConfig, BaseStateWithExtensions, StateWithExtensions},
        state::Mint,
    };
    let account = w.svm.get_account(mint).unwrap();
    let state = StateWithExtensions::<Mint>::unpack(&account.data).unwrap();
    state.get_extension::<TransferFeeConfig>().unwrap().withheld_amount.into()
}
