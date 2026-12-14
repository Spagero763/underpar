mod common;

use {
    anchor_lang::{
        prelude::Pubkey, solana_program::instruction::AccountMeta, AccountSerialize, Event, InstructionData,
        ToAccountMetas,
    },
    anchor_spl::token_2022::spl_token_2022::extension::transfer_fee::TransferFee,
    base64::Engine,
    common::*,
    serde_json::{json, Value},
    underpar::{
        events::{Cancelled, Filled, Placed},
        par::{due, Multiplier, Side},
        state::Order,
    },
};

fn multiplier(value: f64) -> Multiplier {
    Multiplier::from_f64_bits(value.to_bits()).unwrap()
}

fn side(decimals: u8, value: f64) -> Side {
    Side { decimals, multiplier: multiplier(value) }
}

fn hex(bits: u64) -> String {
    format!("{bits:016x}")
}

fn hex_bytes(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Multipliers, amounts owed and fees, from a fixed seed.
fn maths() -> Value {
    let mut rng = Rng(0x005e_ed0f_9a12);
    let listed = [1.0, 5.0, 10.0, 1.4861347, 0.1, 2.5, 1.0 / 3.0, 1e-6, 1e6, f64::MAX, f64::MIN_POSITIVE];
    let refused = [0.0, -0.0, -1.0, f64::MIN_POSITIVE / 2.0, f64::INFINITY, f64::NAN];

    let mut multipliers = Vec::new();
    for value in listed {
        let m = multiplier(value);
        multipliers
            .push(json!({ "bits": hex(value.to_bits()), "mantissa": m.mantissa.to_string(), "exponent": m.exponent }));
    }
    for value in refused {
        assert_eq!(Multiplier::from_f64_bits(value.to_bits()), None);
        multipliers.push(json!({ "bits": hex(value.to_bits()), "mantissa": null, "exponent": null }));
    }

    let mut dues = Vec::new();
    let mut push = |give_amount: u64, par_bps: u32, give: (u8, f64), get: (u8, f64)| {
        let owed = due(give_amount, par_bps, &side(give.0, give.1), &side(get.0, get.1));
        dues.push(json!({
            "giveAmount": give_amount.to_string(),
            "parBps": par_bps,
            "giveDecimals": give.0,
            "giveMultiplier": hex(give.1.to_bits()),
            "getDecimals": get.0,
            "getMultiplier": hex(get.1.to_bits()),
            "due": owed.map(|n| n.to_string()),
        }));
    };
    push(100_000_000, 9_700, (9, 10.0), (6, 1.0));
    push(200_000_000, 8_300, (9, 5.0), (6, 1.0));
    push(1_000_000, 15_000, (6, 1.0), (9, 10.0));
    push(1, 9_700, (9, 10.0), (6, 1.0));
    push(u64::MAX, u32::MAX, (0, 10.0), (6, 1.0));
    push(1, 1, (0, 1.0), (255, 1.0));
    push(1, 1, (0, f64::MAX), (0, f64::MIN_POSITIVE));
    for _ in 0..600 {
        let amount = rng.next() >> rng.range(0, 63);
        let bps = rng.range(1, 200_000) as u32;
        let pick = |rng: &mut Rng| match rng.range(0, 2) {
            0 => rng.pick(&listed[..9]),
            1 => f64::from_bits((1023 + rng.range(0, 40) - 20) << 52 | rng.next() >> 12),
            _ => f64::from_bits(rng.range(1, 0x7fe) << 52 | rng.next() >> 12),
        };
        let give = (rng.range(0, 18) as u8, pick(&mut rng));
        let get = (rng.range(0, 18) as u8, pick(&mut rng));
        push(amount, bps, give, get);
    }

    let mut fees = Vec::new();
    for _ in 0..300 {
        let basis_points = rng.pick(&[0u16, 1, 50, 100, 500, 2_500, 9_999, 10_000]);
        let maximum_fee = rng.pick(&[u64::MAX, 0, 1, 5_000, 1_000_000_000]);
        let amount = rng.next() >> rng.range(0, 63);
        let fee = TransferFee {
            epoch: 0.into(),
            maximum_fee: maximum_fee.into(),
            transfer_fee_basis_points: basis_points.into(),
        };
        fees.push(json!({
            "basisPoints": basis_points,
            "maximumFee": maximum_fee.to_string(),
            "amount": amount.to_string(),
            "fee": fee.calculate_fee(amount).unwrap().to_string(),
            "grossFor": fee.calculate_pre_fee_amount(amount).map(|n| n.to_string()),
        }));
    }

    json!({ "multipliers": multipliers, "dues": dues, "fees": fees })
}

fn instruction(name: &str, accounts: impl ToAccountMetas, data: impl InstructionData) -> Value {
    let metas: Vec<Value> = accounts
        .to_account_metas(None)
        .into_iter()
        .map(|AccountMeta { pubkey, is_signer, is_writable }| {
            json!({ "pubkey": pubkey.to_string(), "isSigner": is_signer, "isWritable": is_writable })
        })
        .collect();
    json!({ "name": name, "accounts": metas, "data": hex_bytes(&data.data()) })
}

/// Instructions as Anchor encodes them, an order account as the program stores it, and its events as logged.
fn encodings() -> Value {
    let maker = Pubkey::new_from_array([7; 32]);
    let taker = Pubkey::new_from_array([9; 32]);
    let id = 0x0102_0304_0506_0708;
    let order = World::order_address(&maker, id);
    let vault = World::vault_address(&order);
    let ata = |owner: &Pubkey, mint: &Pubkey, program: &Pubkey| {
        spl_associated_token_account_interface::address::get_associated_token_address_with_program_id(
            owner, mint, program,
        )
    };
    // a classic mint stands in on one side so both token programs appear in the derivations
    let classic = Pubkey::new_from_array([3; 32]);

    let place = underpar::accounts::Place {
        maker,
        order,
        vault,
        give_mint: ANTHROPIC,
        get_mint: classic,
        maker_give_account: ata(&maker, &ANTHROPIC, &TOKEN_2022),
        give_token_program: TOKEN_2022,
        system_program: SYSTEM,
    };
    let fill = underpar::accounts::Fill {
        taker,
        maker,
        order,
        vault,
        give_mint: ANTHROPIC,
        get_mint: classic,
        taker_give_account: ata(&taker, &ANTHROPIC, &TOKEN_2022),
        taker_get_account: ata(&taker, &classic, &TOKEN),
        maker_get_account: ata(&maker, &classic, &TOKEN),
        give_token_program: TOKEN_2022,
        get_token_program: TOKEN,
    };
    let cancel = underpar::accounts::Cancel {
        maker,
        order,
        vault,
        give_mint: ANTHROPIC,
        maker_give_account: ata(&maker, &ANTHROPIC, &TOKEN_2022),
        give_token_program: TOKEN_2022,
    };
    let place_args =
        underpar::instruction::Place { id, give_amount: 1_000_000_000, par_bps: 9_700, expires_at: 1_800_000_000 };
    let fill_args = underpar::instruction::Fill { give_amount: 123_456_789, max_pay: u64::MAX - 1 };

    let stored = Order {
        maker,
        give_mint: ANTHROPIC,
        get_mint: classic,
        id,
        give_remaining: 990_000_000,
        expires_at: 1_800_000_000,
        par_bps: 9_700,
        bump: 254,
        vault_bump: 253,
    };
    let mut account = Vec::new();
    stored.try_serialize(&mut account).unwrap();

    let logged = |bytes: Vec<u8>| format!("Program data: {}", base64::engine::general_purpose::STANDARD.encode(bytes));
    let placed = Placed {
        order,
        maker,
        give_mint: ANTHROPIC,
        get_mint: classic,
        id,
        give_amount: 990_000_000,
        par_bps: 9_700,
        expires_at: 1_800_000_000,
    };
    let filled = Filled {
        order,
        maker,
        taker,
        give_mint: ANTHROPIC,
        get_mint: classic,
        give_amount: 123_456_789,
        paid: 1_197_531,
        received: 1_197_531,
        give_remaining: 866_543_211,
    };
    let cancelled = Cancelled { order, maker, returned: 866_543_211 };
    let logs = vec![
        format!("Program {} invoke [1]", underpar::ID),
        "Program log: Instruction: Place".to_string(),
        logged(placed.data()),
        format!("Program {} success", underpar::ID),
        format!("Program {} invoke [1]", underpar::ID),
        format!("Program {TOKEN_2022} invoke [2]"),
        // the same bytes logged by another program are not this program's event
        logged(cancelled.data()),
        format!("Program {TOKEN_2022} success"),
        logged(filled.data()),
        format!("Program {} success", underpar::ID),
        format!("Program {} invoke [1]", underpar::ID),
        logged(cancelled.data()),
        format!("Program {} success", underpar::ID),
    ];

    json!({
        "programId": underpar::ID.to_string(),
        "maker": maker.to_string(),
        "taker": taker.to_string(),
        "id": id.to_string(),
        "order": order.to_string(),
        "vault": vault.to_string(),
        "giveMint": ANTHROPIC.to_string(),
        "getMint": classic.to_string(),
        "instructions": [
            instruction("place", place, place_args),
            instruction("fill", fill, fill_args),
            instruction("cancel", cancel, underpar::instruction::Cancel {}),
        ],
        "orderAccount": hex_bytes(&account),
        "logs": logs,
    })
}

/// What the TypeScript client is checked against.
#[test]
fn client_vectors_are_current() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../sdk/test/vectors.json");
    let fresh = serde_json::to_string_pretty(&json!({ "maths": maths(), "encodings": encodings() })).unwrap() + "\n";
    if std::env::var_os("UNDERPAR_WRITE_VECTORS").is_some() {
        std::fs::write(&path, &fresh).unwrap();
    }
    let committed = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(committed == fresh, "sdk/test/vectors.json is stale: run the tests once with UNDERPAR_WRITE_VECTORS=1");
}
