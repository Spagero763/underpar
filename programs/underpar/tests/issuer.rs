mod common;

use {
    anchor_lang::prelude::Pubkey, anchor_spl::token_2022::spl_token_2022::error::TokenError, common::*,
    underpar::error::UnderparError,
};

/// A resting ask of 9.9 Anthropic share-equivalents at 0.97, and a taker with ANT.
fn resting_ask() -> (World, Pubkey, Pubkey, Resting) {
    let mut w = World::new();
    let (maker, taker) = (w.wallet(), w.wallet());
    w.fund(&maker, &ANTHROPIC, 10 * LOCKED_SHARE);
    w.fund(&taker, &ANT, 1_000 * PUBLIC_SHARE);
    let order = w.place(maker, ANTHROPIC, ANT, 10 * LOCKED_SHARE, 9_700, 0).unwrap();
    (w, maker, taker, order)
}

#[test]
fn the_multiplier_switches_at_its_effective_timestamp() {
    let mut w = World::new();
    let (maker, taker) = (w.wallet(), w.wallet());
    w.fund(&maker, &ANTHROPIC, 10 * LOCKED_SHARE);
    w.fund(&taker, &ANT, 100 * PUBLIC_SHARE);

    // one second before the split stored in the mint, a raw unit is still a tenth of what it is now
    w.set_time(ANTHROPIC_SPLIT - 1);
    assert_eq!(w.multiplier(&ANTHROPIC), 1.0);
    let order = w.place(maker, ANTHROPIC, ANT, 10 * LOCKED_SHARE, 9_700, 0).unwrap();
    refused(w.fill(taker, &order, LOCKED_SHARE, 96_999), UnderparError::PayAboveMax);
    w.fill(taker, &order, LOCKED_SHARE, 97_000).unwrap();
    assert_eq!(w.held(&maker, &ANT), 97_000);

    // at the timestamp itself the new multiplier is in force, as it is for Token-2022
    w.set_time(ANTHROPIC_SPLIT);
    assert_eq!(w.multiplier(&ANTHROPIC), 10.0);
    refused(w.fill(taker, &order, LOCKED_SHARE, 969_999), UnderparError::PayAboveMax);
    w.fill(taker, &order, LOCKED_SHARE, 970_000).unwrap();
    assert_eq!(w.held(&maker, &ANT), 97_000 + 970_000);
}

#[test]
fn an_order_placed_before_a_split_is_filled_at_the_new_ratio() {
    let (mut w, maker, taker, order) = resting_ask();
    assert_eq!(w.due(&order, LOCKED_SHARE), 970_000);

    // the issuer schedules a two for one split with its own key and the real instruction
    w.set_multiplier(&ANTHROPIC, 20.0, NOW + 3_600).unwrap();
    w.fill(taker, &order, LOCKED_SHARE, 970_000).unwrap();

    w.set_time(NOW + 3_600);
    refused(w.fill(taker, &order, LOCKED_SHARE, 970_000), UnderparError::PayAboveMax);
    w.fill(taker, &order, LOCKED_SHARE, 1_940_000).unwrap();
    assert_eq!(w.held(&maker, &ANT), 970_000 + 1_940_000);

    // a split of the share the maker is paid in halves the raw amount owed the other way round
    w.set_multiplier(&ANT, 2.0, NOW + 7_200).unwrap();
    w.set_time(NOW + 7_200);
    w.fill(taker, &order, LOCKED_SHARE, 970_000).unwrap();
    assert_eq!(w.held(&maker, &ANT), 970_000 + 1_940_000 + 970_000);
}

#[test]
fn a_multiplier_that_is_not_a_round_number_is_taken_exactly() {
    let (mut w, maker, taker, order) = resting_ask();
    // the kind of value the OpenAI token carries
    w.set_multiplier(&ANTHROPIC, 1.4861347, NOW).unwrap();
    assert_eq!(w.multiplier(&ANTHROPIC), 1.4861347);

    let mut paid = 0;
    for piece in [1, 7, LOCKED_SHARE, 123_456_789] {
        let due = w.due(&order, piece);
        refused(w.fill(taker, &order, piece, due - 1), UnderparError::PayAboveMax);
        w.fill(taker, &order, piece, due).unwrap();
        paid += due;
    }
    assert_eq!(w.held(&maker, &ANT), paid);
    // 0.1 token is 0.14861347 share-equivalents; at 0.97 that is 144,155.0659 base units, rounded up
    assert_eq!(w.due(&order, LOCKED_SHARE), 144_156);
}

#[test]
fn the_transfer_fee_switches_at_the_newer_epoch() {
    // the Anthropic mint stores 500 basis points before epoch 1050 and 100 from it
    for (epoch, arrives) in [(ANTHROPIC_FEE_EPOCH - 1, 950_000_000), (ANTHROPIC_FEE_EPOCH, 990_000_000)] {
        let mut w = World::new();
        w.set_epoch(epoch);
        let maker = w.wallet();
        w.fund(&maker, &ANTHROPIC, 10 * LOCKED_SHARE);
        let order = w.place(maker, ANTHROPIC, ANT, 10 * LOCKED_SHARE, 9_700, 0).unwrap();
        assert_eq!(w.balance(&order.vault), arrives);
        assert_eq!(w.order(&order.address).unwrap().give_remaining, arrives);
        assert_eq!(w.withheld(&order.vault), 10 * LOCKED_SHARE - arrives);
    }

    // paid in the fee token, the maker is made whole at either rate and the taker carries the difference
    for (epoch, pay) in [(ANTHROPIC_FEE_EPOCH - 1, 157_894_737), (ANTHROPIC_FEE_EPOCH, 151_515_152)] {
        let mut w = World::new();
        w.set_epoch(epoch);
        let (maker, taker) = (w.wallet(), w.wallet());
        w.fund(&maker, &ANT, PUBLIC_SHARE);
        w.fund(&taker, &ANTHROPIC, 10 * LOCKED_SHARE);
        let order = w.place(maker, ANT, ANTHROPIC, PUBLIC_SHARE, 15_000, 0).unwrap();
        refused(w.fill(taker, &order, PUBLIC_SHARE, pay - 1), UnderparError::PayAboveMax);
        w.fill(taker, &order, PUBLIC_SHARE, pay).unwrap();
        assert_eq!(w.held(&maker, &ANTHROPIC), 150_000_000);
        assert_eq!(w.held(&taker, &ANTHROPIC), 10 * LOCKED_SHARE - pay);
    }
}

#[test]
fn a_fee_raised_while_an_order_rests_falls_on_the_taker_and_on_cancel() {
    let (mut w, maker, taker, order) = resting_ask();
    // Token-2022 applies a new fee two epochs after the issuer sets it
    w.set_fee(&ANTHROPIC, 300, u64::MAX).unwrap();
    assert_eq!(w.fee_on(&ANTHROPIC, 10_000), 100);
    w.set_epoch(EPOCH + 2);
    assert_eq!(w.fee_on(&ANTHROPIC, 10_000), 300);

    w.fill(taker, &order, LOCKED_SHARE, 970_000).unwrap();
    assert_eq!(w.held(&maker, &ANT), 970_000);
    assert_eq!(w.held(&taker, &ANTHROPIC), 97_000_000);

    w.cancel(&order).unwrap();
    assert_eq!(w.held(&maker, &ANTHROPIC), 890_000_000 - 26_700_000);
}

#[test]
fn a_paused_give_mint_stops_place_fill_and_cancel_until_resumed() {
    let (mut w, maker, taker, order) = resting_ask();
    let other = w.wallet();
    w.fund(&other, &ANTHROPIC, LOCKED_SHARE);

    w.pause(&ANTHROPIC).unwrap();
    refused_by_token(w.place(other, ANTHROPIC, ANT, LOCKED_SHARE, 9_700, 0), TOKEN_2022, TokenError::MintPaused);
    refused_by_token(w.fill(taker, &order, LOCKED_SHARE, u64::MAX), TOKEN_2022, TokenError::MintPaused);
    refused_by_token(w.cancel(&order), TOKEN_2022, TokenError::MintPaused);
    // nothing moved
    assert_eq!(w.balance(&order.vault), 990_000_000);
    assert_eq!(w.held(&maker, &ANT), 0);
    assert_eq!(w.held(&taker, &ANT), 1_000 * PUBLIC_SHARE);

    w.resume(&ANTHROPIC).unwrap();
    w.fill(taker, &order, LOCKED_SHARE, 970_000).unwrap();
    w.cancel(&order).unwrap();
    assert_eq!(w.held(&maker, &ANTHROPIC), 881_100_000);
}

#[test]
fn a_paused_get_mint_stops_fills_but_not_cancel() {
    let (mut w, maker, taker, order) = resting_ask();
    w.pause(&ANT).unwrap();
    refused_by_token(w.fill(taker, &order, LOCKED_SHARE, u64::MAX), TOKEN_2022, TokenError::MintPaused);
    w.cancel(&order).unwrap();
    assert_eq!(w.held(&maker, &ANTHROPIC), 980_100_000);
}

#[test]
fn a_frozen_vault_strands_the_order_until_thawed() {
    let (mut w, maker, taker, order) = resting_ask();
    let before = w.lamports(&maker);

    w.freeze(&order.vault, &ANTHROPIC).unwrap();
    refused_by_token(w.fill(taker, &order, LOCKED_SHARE, u64::MAX), TOKEN_2022, TokenError::AccountFrozen);
    refused_by_token(w.cancel(&order), TOKEN_2022, TokenError::AccountFrozen);
    assert_eq!(w.balance(&order.vault), 990_000_000);
    assert_eq!(w.held(&taker, &ANT), 1_000 * PUBLIC_SHARE);

    w.thaw(&order.vault, &ANTHROPIC).unwrap();
    w.cancel(&order).unwrap();
    assert_eq!(w.held(&maker, &ANTHROPIC), 980_100_000);
    assert!(w.lamports(&maker) > before);
}

#[test]
fn a_frozen_maker_account_stops_fills_and_the_maker_can_still_leave() {
    let (mut w, maker, taker, order) = resting_ask();
    let receiving = w.open(&maker, &ANT);
    w.freeze(&receiving, &ANT).unwrap();
    refused_by_token(w.fill(taker, &order, LOCKED_SHARE, u64::MAX), TOKEN_2022, TokenError::AccountFrozen);
    w.cancel(&order).unwrap();
    assert_eq!(w.held(&maker, &ANTHROPIC), 980_100_000);
}

#[test]
fn a_default_of_frozen_accounts_stops_new_orders_and_new_takers() {
    let (mut w, maker, taker, order) = resting_ask();
    let (other, newcomer) = (w.wallet(), w.wallet());
    w.fund(&other, &ANTHROPIC, LOCKED_SHARE);
    w.fund(&newcomer, &ANT, PUBLIC_SHARE);
    w.open(&taker, &ANTHROPIC);

    w.default_frozen(&ANTHROPIC, true).unwrap();
    // a new vault starts frozen, so nothing can be escrowed in it
    refused_by_token(w.place(other, ANTHROPIC, ANT, LOCKED_SHARE, 9_700, 0), TOKEN_2022, TokenError::AccountFrozen);
    assert_eq!(w.held(&other, &ANTHROPIC), LOCKED_SHARE);
    // and a taker whose account opens after the switch cannot receive from the vault
    refused_by_token(w.fill(newcomer, &order, LOCKED_SHARE, u64::MAX), TOKEN_2022, TokenError::AccountFrozen);
    assert_eq!(w.held(&newcomer, &ANT), PUBLIC_SHARE);

    // accounts that were open before are not touched
    w.fill(taker, &order, LOCKED_SHARE, 970_000).unwrap();
    w.cancel(&order).unwrap();
    assert_eq!(w.held(&maker, &ANTHROPIC), 881_100_000);

    w.default_frozen(&ANTHROPIC, false).unwrap();
    w.place(other, ANTHROPIC, ANT, LOCKED_SHARE, 9_700, 0).unwrap();
}

#[test]
fn the_permanent_delegate_can_take_from_a_vault_and_the_order_shrinks_to_what_is_left() {
    let (mut w, maker, taker, order) = resting_ask();
    let bystander = w.wallet();
    w.fund(&bystander, &ANTHROPIC, 10 * LOCKED_SHARE);
    let untouched = w.place(bystander, ANTHROPIC, ANT, 10 * LOCKED_SHARE, 9_800, 0).unwrap();

    // the issuer moves 6 of the 9.9 share-equivalents out with the delegate key
    let issuer_account = w.open(&Pubkey::new_unique(), &ANTHROPIC);
    w.delegate_pull(&ANTHROPIC, &order.vault, &issuer_account, 600_000_000).unwrap();
    assert_eq!(w.balance(&order.vault), 390_000_000);
    // the order account is only brought up to date by the next instruction that touches it
    assert_eq!(w.order(&order.address).unwrap().give_remaining, 990_000_000);

    // nobody can be sold what is no longer there, and no payment is taken for it
    refused(w.fill(taker, &order, 390_000_001, u64::MAX), UnderparError::ExceedsRemaining);
    assert_eq!(w.held(&taker, &ANT), 1_000 * PUBLIC_SHARE);

    // what is left still trades at the order's price
    w.fill(taker, &order, 90_000_000, 873_000).unwrap();
    assert_eq!(w.order(&order.address).unwrap().give_remaining, 300_000_000);
    assert_eq!(w.held(&maker, &ANT), 873_000);
    w.fill(taker, &order, 300_000_000, 2_910_000).unwrap();
    assert!(!w.exists(&order.vault) && !w.exists(&order.address));

    // the order next to it is as it was
    assert_eq!(w.balance(&untouched.vault), 990_000_000);
    let due = w.due(&untouched, 990_000_000);
    w.fill(taker, &untouched, 990_000_000, due).unwrap();
    assert_eq!(w.held(&bystander, &ANT), due);
}

#[test]
fn a_vault_emptied_by_the_delegate_can_only_be_closed_by_its_maker() {
    let (mut w, maker, taker, order) = resting_ask();
    let before_place = w.lamports(&maker) + w.lamports(&order.vault) + w.lamports(&order.address);
    let issuer_account = w.open(&Pubkey::new_unique(), &ANTHROPIC);
    w.delegate_pull(&ANTHROPIC, &order.vault, &issuer_account, 990_000_000).unwrap();

    refused(w.fill(taker, &order, 1, u64::MAX), UnderparError::ExceedsRemaining);
    refused(w.fill(taker, &order, 0, u64::MAX), UnderparError::ZeroAmount);

    // even with the mint paused: there is nothing to transfer, only fees to harvest and accounts to close
    w.pause(&ANTHROPIC).unwrap();
    w.cancel(&order).unwrap();
    assert!(!w.exists(&order.vault) && !w.exists(&order.address));
    assert_eq!(w.held(&maker, &ANTHROPIC), 0);
    assert_eq!(w.lamports(&maker), before_place);
}

#[test]
fn tokens_sent_to_a_vault_from_outside_join_the_order() {
    let (mut w, maker, taker, order) = resting_ask();
    let stranger = w.wallet();
    w.fund(&stranger, &ANTHROPIC, LOCKED_SHARE);
    let from = w.ata(&stranger, &ANTHROPIC);
    let transfer = anchor_spl::token_2022::spl_token_2022::instruction::transfer_checked(
        &TOKEN_2022,
        &from,
        &ANTHROPIC,
        &order.vault,
        &stranger,
        &[],
        LOCKED_SHARE,
        9,
    );
    w.send(&[transfer.unwrap()]).unwrap();
    assert_eq!(w.balance(&order.vault), 990_000_000 + 99_000_000);

    // it cannot block the close: the last fill takes the whole balance and the maker is paid for all of it
    let due = w.due(&order, 1_089_000_000);
    w.fill(taker, &order, 1_089_000_000, due).unwrap();
    assert_eq!(w.held(&maker, &ANT), due);
    assert!(!w.exists(&order.vault) && !w.exists(&order.address));
}

#[test]
fn a_hook_program_set_after_placement_stops_fills_and_cancel() {
    let (mut w, maker, taker, order) = resting_ask();
    let hook = Pubkey::new_unique();

    // on the mint the maker is paid in: fills are refused, the maker can leave
    w.set_hook(&ANT, Some(hook)).unwrap();
    refused(w.fill(taker, &order, LOCKED_SHARE, u64::MAX), UnderparError::TransferHookSet);
    w.set_hook(&ANT, None).unwrap();

    // on the escrowed mint: fills are refused, and Token-2022 fails the transfer back to the maker
    // because the hook program and its accounts are not part of the instruction
    w.set_hook(&ANTHROPIC, Some(hook)).unwrap();
    refused(w.fill(taker, &order, LOCKED_SHARE, u64::MAX), UnderparError::TransferHookSet);
    let stuck = w.cancel(&order).expect_err("the transfer cannot run without the hook program");
    assert!(stuck.contains(&format!("Program {TOKEN_2022} failed")), "{stuck}");
    assert_eq!(w.balance(&order.vault), 990_000_000);

    w.set_hook(&ANTHROPIC, None).unwrap();
    w.cancel(&order).unwrap();
    assert_eq!(w.held(&maker, &ANTHROPIC), 980_100_000);
}
