mod common;

use {
    anchor_lang::{prelude::Pubkey, solana_program::instruction::Instruction, InstructionData, ToAccountMetas},
    anchor_spl::token_2022::spl_token_2022::{
        error::TokenError,
        extension::{interest_bearing_mint, transfer_hook, ExtensionType},
    },
    common::*,
    underpar::error::UnderparError,
};

fn market() -> (World, Pubkey, Pubkey) {
    let mut w = World::new();
    let (maker, taker) = (w.wallet(), w.wallet());
    w.fund(&maker, &ANTHROPIC, 100 * LOCKED_SHARE);
    w.fund(&taker, &ANT, 1_000 * PUBLIC_SHARE);
    (w, maker, taker)
}

fn resting() -> (World, Pubkey, Pubkey, Resting) {
    let (mut w, maker, taker) = market();
    let order = w.place(maker, ANTHROPIC, ANT, 10 * LOCKED_SHARE, 9_700, 0).unwrap();
    w.open(&maker, &ANT);
    w.open(&taker, &ANTHROPIC);
    (w, maker, taker, order)
}

fn fill(w: &mut World, accounts: underpar::accounts::Fill, give_amount: u64) -> Result<(), String> {
    w.run(accounts, underpar::instruction::Fill { give_amount, max_pay: u64::MAX })
}

/// Everything a failed attempt must leave alone.
fn untouched(w: &World, order: &Resting, taker: &Pubkey) {
    assert_eq!(w.balance(&order.vault), 990_000_000);
    assert_eq!(w.order(&order.address).unwrap().give_remaining, 990_000_000);
    assert_eq!(w.held(&order.maker, &ANT), 0);
    assert_eq!(w.held(taker, &ANT), 1_000 * PUBLIC_SHARE);
    assert_eq!(w.held(taker, &ANTHROPIC), 0);
}

#[test]
fn place_refuses_zero_amounts_and_a_zero_price() {
    let (mut w, maker, _) = market();
    refused(w.place(maker, ANTHROPIC, ANT, 0, 9_700, 0), UnderparError::ZeroAmount);
    refused(w.place(maker, ANTHROPIC, ANT, LOCKED_SHARE, 0, 0), UnderparError::ZeroPrice);
}

#[test]
fn place_refuses_the_same_mint_on_both_sides() {
    let (mut w, maker, _) = market();
    refused(w.place(maker, ANTHROPIC, ANTHROPIC, LOCKED_SHARE, 9_700, 0), UnderparError::SameMint);
}

#[test]
fn place_refuses_an_expiry_that_has_passed() {
    let (mut w, maker, _) = market();
    refused(w.place(maker, ANTHROPIC, ANT, LOCKED_SHARE, 9_700, NOW), UnderparError::ExpiryInPast);
    refused(w.place(maker, ANTHROPIC, ANT, LOCKED_SHARE, 9_700, -1), UnderparError::ExpiryInPast);
    w.place(maker, ANTHROPIC, ANT, LOCKED_SHARE, 9_700, NOW + 1).unwrap();
}

#[test]
fn place_refuses_a_mint_that_no_token_program_owns() {
    let (mut w, maker, _) = market();
    // a byte for byte copy of the ANT mint under another owner
    let forged = Pubkey::new_unique();
    let mut account = w.svm.get_account(&ANT).unwrap();
    account.owner = Pubkey::new_unique();
    w.svm.set_account(forged, account).unwrap();

    refused_by_anchor(w.place(maker, ANTHROPIC, forged, LOCKED_SHARE, 9_700, 0), ANCHOR_WRONG_OWNER);

    let id = w.next_id();
    let mut accounts = w.place_accounts(maker, ANTHROPIC, ANT, id);
    accounts.give_mint = forged;
    accounts.give_token_program = TOKEN_2022;
    let args = underpar::instruction::Place { id, give_amount: LOCKED_SHARE, par_bps: 9_700, expires_at: 0 };
    refused_by_anchor(w.run(accounts, args), ANCHOR_WRONG_OWNER);
}

#[test]
fn place_refuses_a_mint_with_a_transfer_hook_program() {
    let (mut w, maker, _) = market();
    let hook_program = Pubkey::new_unique();
    let hooked = w.new_mint(
        TOKEN_2022,
        6,
        Some((ExtensionType::TransferHook, &|mint| {
            transfer_hook::instruction::initialize(&TOKEN_2022, mint, None, Some(hook_program)).unwrap()
        })),
    );
    w.fund(&maker, &hooked, 1_000_000);

    refused(w.place(maker, hooked, ANT, 1_000_000, 9_700, 0), UnderparError::TransferHookSet);
    refused(w.place(maker, ANTHROPIC, hooked, LOCKED_SHARE, 9_700, 0), UnderparError::TransferHookSet);

    // the four real mints carry the extension with no program set, and are accepted
    w.place(maker, ANTHROPIC, ANT, LOCKED_SHARE, 9_700, 0).unwrap();
}

#[test]
fn place_refuses_an_interest_bearing_mint() {
    let (mut w, maker, _) = market();
    let bearing = w.new_mint(
        TOKEN_2022,
        6,
        Some((ExtensionType::InterestBearingConfig, &|mint| {
            interest_bearing_mint::instruction::initialize(&TOKEN_2022, mint, None, 500).unwrap()
        })),
    );
    w.fund(&maker, &bearing, 1_000_000);
    refused(w.place(maker, bearing, ANT, 1_000_000, 9_700, 0), UnderparError::InterestBearingMint);
    refused(w.place(maker, ANTHROPIC, bearing, LOCKED_SHARE, 9_700, 0), UnderparError::InterestBearingMint);
}

#[test]
fn place_refuses_token_accounts_that_do_not_fit() {
    let (mut w, maker, _) = market();
    let stranger = w.wallet();
    w.fund(&stranger, &ANTHROPIC, 100 * LOCKED_SHARE);
    w.fund(&maker, &SPACEX, 100 * LOCKED_SHARE);
    let args = |id| underpar::instruction::Place { id, give_amount: LOCKED_SHARE, par_bps: 9_700, expires_at: 0 };

    // somebody else's tokens
    let id = w.next_id();
    let mut accounts = w.place_accounts(maker, ANTHROPIC, ANT, id);
    accounts.maker_give_account = w.ata(&stranger, &ANTHROPIC);
    refused_by_token(w.run(accounts, args(id)), TOKEN_2022, TokenError::OwnerMismatch);

    // an account of another mint
    let id = w.next_id();
    let mut accounts = w.place_accounts(maker, ANTHROPIC, ANT, id);
    accounts.maker_give_account = w.ata(&maker, &SPACEX);
    refused_by_anchor(w.run(accounts, args(id)), ANCHOR_TOKEN_MINT);

    // the wrong token program for the mint
    let id = w.next_id();
    let mut accounts = w.place_accounts(maker, ANTHROPIC, ANT, id);
    accounts.give_token_program = TOKEN;
    let wrong_program = w.run(accounts, args(id)).expect_err("should have been refused");
    // the classic program is asked to open the vault and does not recognise the mint
    assert!(wrong_program.contains(&format!("Program {TOKEN} failed: invalid account data")), "{wrong_program}");

    // a vault that is not the order's own
    let id = w.next_id();
    let mut accounts = w.place_accounts(maker, ANTHROPIC, ANT, id);
    accounts.vault = World::vault_address(&Pubkey::new_unique());
    refused_by_anchor(w.run(accounts, args(id)), ANCHOR_SEEDS);

    assert_eq!(w.held(&stranger, &ANTHROPIC), 100 * LOCKED_SHARE);
    assert_eq!(w.held(&maker, &ANTHROPIC), 100 * LOCKED_SHARE);
}

#[test]
fn an_order_id_cannot_be_used_twice() {
    let (mut w, maker, _) = market();
    let id = w.next_id();
    let args = || underpar::instruction::Place { id, give_amount: LOCKED_SHARE, par_bps: 9_700, expires_at: 0 };
    let accounts = w.place_accounts(maker, ANTHROPIC, ANT, id);
    w.run(accounts, args()).unwrap();
    let accounts = w.place_accounts(maker, ANTHROPIC, ANT, id);
    let again = w.run(accounts, args()).expect_err("the order account exists");
    assert!(again.contains("already in use"), "{again}");
}

#[test]
fn fill_refuses_zero_and_more_than_the_vault_holds() {
    let (mut w, _, taker, order) = resting();
    refused(w.fill(taker, &order, 0, u64::MAX), UnderparError::ZeroAmount);
    refused(w.fill(taker, &order, 990_000_001, u64::MAX), UnderparError::ExceedsRemaining);
    untouched(&w, &order, &taker);
}

#[test]
fn fill_refuses_an_expired_order_and_cancel_still_works() {
    let (mut w, maker, taker) = market();
    let order = w.place(maker, ANTHROPIC, ANT, 10 * LOCKED_SHARE, 9_700, NOW + 60).unwrap();

    w.set_time(NOW + 59);
    w.fill(taker, &order, LOCKED_SHARE, u64::MAX).unwrap();
    w.set_time(NOW + 60);
    refused(w.fill(taker, &order, LOCKED_SHARE, u64::MAX), UnderparError::OrderExpired);
    w.set_time(NOW + 86_400);
    refused(w.fill(taker, &order, LOCKED_SHARE, u64::MAX), UnderparError::OrderExpired);

    w.cancel(&order).unwrap();
    assert_eq!(w.held(&maker, &ANTHROPIC), 90 * LOCKED_SHARE + 881_100_000);
}

#[test]
fn a_fill_needs_the_makers_receiving_account_to_exist() {
    let (mut w, maker, taker) = market();
    let order = w.place(maker, ANTHROPIC, ANT, 10 * LOCKED_SHARE, 9_700, 0).unwrap();
    w.open(&taker, &ANTHROPIC);

    let accounts = w.fill_accounts(taker, &order);
    refused_by_anchor(fill(&mut w, accounts, LOCKED_SHARE), ANCHOR_NOT_INITIALIZED);
    assert_eq!(w.balance(&order.vault), 990_000_000);

    // anyone can open it for the maker, and the fill then goes through
    w.open(&maker, &ANT);
    let accounts = w.fill_accounts(taker, &order);
    fill(&mut w, accounts, LOCKED_SHARE).unwrap();
    assert_eq!(w.held(&maker, &ANT), w.due(&order, LOCKED_SHARE));
}

#[test]
fn a_taker_cannot_pay_into_an_account_of_their_own() {
    let (mut w, _, taker, order) = resting();
    let accomplice = w.wallet();

    // the account the taker pays from, named as the one to be paid
    let mut accounts = w.fill_accounts(taker, &order);
    accounts.maker_get_account = accounts.taker_get_account;
    refused_by_anchor(fill(&mut w, accounts, LOCKED_SHARE), ANCHOR_DUPLICATE);

    // a second wallet's ANT account: right mint, wrong owner
    let mut accounts = w.fill_accounts(taker, &order);
    accounts.maker_get_account = w.open(&accomplice, &ANT);
    refused_by_anchor(fill(&mut w, accounts, LOCKED_SHARE), ANCHOR_TOKEN_OWNER);

    // an account the maker does own, but not the associated one the order pays into
    let side_account = plain_token_account(&mut w, &order.maker, &ANT);
    let mut accounts = w.fill_accounts(taker, &order);
    accounts.maker_get_account = side_account;
    refused_by_anchor(fill(&mut w, accounts, LOCKED_SHARE), ANCHOR_ASSOCIATED);
    untouched(&w, &order, &taker);
}

#[test]
fn a_taker_cannot_name_another_wallet_as_the_maker() {
    let (mut w, _, taker, order) = resting();
    let accomplice = w.wallet();
    let mut accounts = w.fill_accounts(taker, &order);
    accounts.maker = accomplice;
    accounts.maker_get_account = w.open(&accomplice, &ANT);
    refused_by_anchor(fill(&mut w, accounts, 990_000_000), ANCHOR_HAS_ONE);
    untouched(&w, &order, &taker);
}

#[test]
fn a_taker_cannot_pay_in_a_cheaper_mint() {
    let (mut w, maker, taker, order) = resting();
    // SPCX has the decimals and multiplier of ANT; so does a worthless mint the taker makes up
    let worthless = w.new_mint(TOKEN_2022, 6, None);
    for cheaper in [SPCX, worthless] {
        w.fund(&taker, &cheaper, 1_000 * PUBLIC_SHARE);
        w.open(&maker, &cheaper);
        let mut accounts = w.fill_accounts(taker, &order);
        accounts.get_mint = cheaper;
        accounts.taker_get_account = w.ata(&taker, &cheaper);
        accounts.maker_get_account = w.ata(&maker, &cheaper);
        refused_by_anchor(fill(&mut w, accounts, LOCKED_SHARE), ANCHOR_HAS_ONE);
    }
    untouched(&w, &order, &taker);
}

#[test]
fn a_taker_cannot_swap_in_a_mint_with_kinder_terms() {
    // an order on the SpaceX token cannot be read with the Anthropic mint's multiplier or the reverse
    let (mut w, maker, taker, order) = resting();
    w.fund(&maker, &SPACEX, 10 * LOCKED_SHARE);
    let other = w.place(maker, SPACEX, ANT, 10 * LOCKED_SHARE, 9_700, 0).unwrap();
    w.open(&taker, &SPACEX);

    let mut accounts = w.fill_accounts(taker, &order);
    accounts.give_mint = SPACEX;
    accounts.taker_give_account = w.ata(&taker, &SPACEX);
    refused_by_anchor(fill(&mut w, accounts, LOCKED_SHARE), ANCHOR_HAS_ONE);

    // nor can the cheaper order's price be used to empty the other order's vault
    let mut accounts = w.fill_accounts(taker, &other);
    accounts.vault = order.vault;
    refused_by_anchor(fill(&mut w, accounts, LOCKED_SHARE), ANCHOR_SEEDS);
    untouched(&w, &order, &taker);
}

#[test]
fn a_cheap_order_cannot_open_someone_elses_vault() {
    let (mut w, _, taker, order) = resting();
    // an accomplice rests an order at a price near nothing, and the taker points it at the other vault
    let accomplice = w.wallet();
    w.fund(&accomplice, &ANTHROPIC, LOCKED_SHARE);
    let cheap = w.place(accomplice, ANTHROPIC, ANT, LOCKED_SHARE, 1, 0).unwrap();
    w.open(&accomplice, &ANT);
    let mut accounts = w.fill_accounts(taker, &cheap);
    accounts.vault = order.vault;
    refused_by_anchor(fill(&mut w, accounts, 990_000_000), ANCHOR_SEEDS);
    untouched(&w, &order, &taker);
}

#[test]
fn a_taker_cannot_spend_someone_elses_tokens() {
    let (mut w, _, taker, order) = resting();
    let rich = w.wallet();
    w.fund(&rich, &ANT, 1_000 * PUBLIC_SHARE);
    let mut accounts = w.fill_accounts(taker, &order);
    accounts.taker_get_account = w.ata(&rich, &ANT);
    refused_by_token(fill(&mut w, accounts, LOCKED_SHARE), TOKEN_2022, TokenError::OwnerMismatch);
    assert_eq!(w.held(&rich, &ANT), 1_000 * PUBLIC_SHARE);
    untouched(&w, &order, &taker);
}

#[test]
fn a_fill_has_to_be_signed_by_the_taker() {
    let (mut w, _, taker, order) = resting();
    let mut metas = w.fill_accounts(taker, &order).to_account_metas(None);
    metas[0].is_signer = false;
    let data = underpar::instruction::Fill { give_amount: LOCKED_SHARE, max_pay: u64::MAX }.data();
    let unsigned = w.send(&[Instruction::new_with_bytes(underpar::ID, &data, metas)]);
    refused_by_anchor(unsigned, ANCHOR_NOT_SIGNER);
    untouched(&w, &order, &taker);
}

#[test]
fn a_maker_cannot_fill_their_own_order_out_of_the_account_it_pays_into() {
    // a transfer from an account to itself moves nothing, so it must not count as payment
    let (mut w, maker, _, order) = resting();
    w.fund(&maker, &ANT, 100 * PUBLIC_SHARE);
    let accounts = w.fill_accounts(maker, &order);
    assert_eq!(accounts.taker_get_account, accounts.maker_get_account);
    refused_by_anchor(fill(&mut w, accounts, LOCKED_SHARE), ANCHOR_DUPLICATE);
    assert_eq!(w.balance(&order.vault), 990_000_000);
    assert_eq!(w.held(&maker, &ANT), 100 * PUBLIC_SHARE);
}

#[test]
fn dust_fills_cost_at_least_one_unit_each() {
    let (mut w, maker, taker, order) = resting();
    // 103 base units are worth less than one base unit of ANT, and still cost one
    for _ in 0..5 {
        refused(w.fill(taker, &order, 103, 0), UnderparError::PayAboveMax);
        w.fill(taker, &order, 103, 1).unwrap();
    }
    assert_eq!(w.held(&maker, &ANT), 5);
    assert_eq!(w.due(&order, 515), 5);
}

#[test]
fn only_the_maker_can_cancel() {
    let (mut w, maker, taker, order) = resting();
    w.open(&taker, &ANTHROPIC);

    // a stranger signing as themselves
    let mut accounts = w.cancel_accounts(&order);
    accounts.maker = taker;
    accounts.maker_give_account = w.ata(&taker, &ANTHROPIC);
    refused_by_anchor(w.run(accounts, underpar::instruction::Cancel {}), ANCHOR_HAS_ONE);

    // the maker named, but not signing
    let mut metas = w.cancel_accounts(&order).to_account_metas(None);
    metas[0].is_signer = false;
    let data = underpar::instruction::Cancel {}.data();
    refused_by_anchor(w.send(&[Instruction::new_with_bytes(underpar::ID, &data, metas)]), ANCHOR_NOT_SIGNER);

    untouched(&w, &order, &taker);
    assert_eq!(w.held(&maker, &ANTHROPIC), 90 * LOCKED_SHARE);
}

#[test]
fn cancel_refuses_accounts_that_do_not_belong_to_the_order() {
    let (mut w, maker, taker, order) = resting();
    w.fund(&maker, &SPACEX, 10 * LOCKED_SHARE);
    let other = w.place(maker, SPACEX, SPCX, 10 * LOCKED_SHARE, 9_700, 0).unwrap();

    let mut accounts = w.cancel_accounts(&order);
    accounts.vault = other.vault;
    refused_by_anchor(w.run(accounts, underpar::instruction::Cancel {}), ANCHOR_SEEDS);

    let mut accounts = w.cancel_accounts(&order);
    accounts.give_mint = SPACEX;
    accounts.maker_give_account = w.ata(&maker, &SPACEX);
    refused_by_anchor(w.run(accounts, underpar::instruction::Cancel {}), ANCHOR_HAS_ONE);

    untouched(&w, &order, &taker);
    assert_eq!(w.balance(&other.vault), 990_000_000);
}

#[test]
fn a_cancelled_or_filled_order_cannot_be_touched_again() {
    let (mut w, _, taker, order) = resting();
    w.cancel(&order).unwrap();
    refused_by_anchor(w.cancel(&order), ANCHOR_NOT_INITIALIZED);
    refused_by_anchor(w.fill(taker, &order, 1, u64::MAX), ANCHOR_NOT_INITIALIZED);
}

/// A second token account for the same owner and mint, at an address that is not the associated one.
fn plain_token_account(w: &mut World, owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    let address = Pubkey::new_unique();
    let associated = w.open(owner, mint);
    let account = w.svm.get_account(&associated).unwrap();
    w.svm.set_account(address, account).unwrap();
    address
}
