// Swaptoad badges: "this wallet held these cards at some point", without saying which notes.
//
// Checked off-chain by the relayer, nothing of this is on chain. The Warptoad circuit and contracts stay as they
// are, this only reads the same commitment tree and hashes notes the way ../circuits does.
//
// A badge is a set of allowed (asset_id, tag) leaves (its Merkle root is `set_root`) and `count` slots. Every used
// slot is a note in the tree owned by this wallet, whose asset is in the set with tag `tag_base + i * tag_step`.
// Different cards: with tag_step 0 the asset ids go up from slot to slot, with a step every slot has its own tag.
//   held 6 different cards     all cards with tag 0, step 0, count 6
//   held an Epic               the Epics, count 1
//   3 variants of one design   tag = design * 8 + variant, step 1, count 3: the private base picks the design
//
// Owned means: the owner hash comes from the wallet's spend key and that note's nullifier secret, and the spend key
// signs (badge_id, recipient). The signature stops notes sent to a made-up key from counting. Spent notes count
// too: there's no nullifier check, that would tell the relayer which notes are ours.
//
// One claim per badge and wallet: badge_nullifier = Poseidon2(spend key, BADGE_DOMAIN, badge_id). The spend key is
// the same for every keyIndex of a wallet, so other keys of the same words don't help.
use eddsa::eddsa_verify;
use poseidon::{poseidon::PoseidonHasher, poseidon2::Poseidon2};

// as in ../circuits/src/constants.nr
global MAX_TREE_DEPTH: u32 = 40;
// 2048 leaves, the catalogue has 1060 cards
global SET_DEPTH: u32 = 11;
global SLOTS: u32 = 10;
// ascii "SWAPTOAD_BADGE", right-aligned
global BADGE_DOMAIN: Field = 0x53574150544f41445f4241444745;

struct Note {
    nullifier_secret: Field,
    shared_nonce: Field,
    circuit_comp_selector: Field,
    circuit_comp_storage_hash: Field,
    asset_id: Field,
    amount: Field,
    // in the commitment tree, siblings padded like ../circuits expects (leaf_and_index_to_root)
    leaf_index: Field,
    siblings: [Field; MAX_TREE_DEPTH],
    // in the badge's set
    tag: Field,
    set_index: Field,
    set_siblings: [Field; SET_DEPTH],
}

struct Signature {
    x: Field,
    y: Field,
    scalar: Field,
}

fn main(
    // the tree the notes are in: root and edge index come from the relayer's own copy, it checks them
    root: pub Field,
    edge_index: pub Field,
    giga_index: pub Field,
    badge_id: pub Field,
    set_root: pub Field,
    count: pub u32,
    tag_step: pub Field,
    // the Flies' pre-commitment: signed, so nobody can take the proof and send the reward elsewhere
    recipient: pub Field,
    badge_nullifier: pub Field,
    pub_x: Field,
    pub_y: Field,
    signature: Signature,
    tag_base: Field,
    notes: [Note; SLOTS],
) {
    assert(count >= 1, "a badge needs at least one card");
    assert(count <= SLOTS, "too many slots");
    assert(
        badge_nullifier == Poseidon2::hash([pub_x, pub_y, BADGE_DOMAIN, badge_id], 4),
        "wrong badge nullifier",
    );
    let sig_hash = Poseidon2::hash([BADGE_DOMAIN, badge_id, recipient], 3);
    assert(
        eddsa_verify::<PoseidonHasher>(pub_x, pub_y, signature.scalar, signature.x, signature.y, sig_hash),
        "invalid signature",
    );

    for i in 0..SLOTS {
        if i < count {
            let n = notes[i];
            let owner_keys_hash = Poseidon2::hash([pub_x, pub_y, n.nullifier_secret], 3);
            let owner_hash = Poseidon2::hash([owner_keys_hash, giga_index], 2);
            let pre = Poseidon2::hash(
                [owner_hash, n.shared_nonce, n.circuit_comp_selector, n.circuit_comp_storage_hash],
                4,
            );
            let commitment = Poseidon2::hash([pre, n.asset_id, n.amount], 3);
            assert(
                leaf_and_index_to_root(n.leaf_index, n.siblings, commitment, edge_index) == root,
                "note not in the tree",
            );

            assert(n.tag == tag_base + (i as Field) * tag_step, "wrong tag for this slot");
            let leaf = Poseidon2::hash([n.asset_id, n.tag], 2);
            assert(set_to_root(n.set_index, n.set_siblings, leaf) == set_root, "card not in this badge");

            // with a step every slot has its own tag, and a card is in the set once: different cards already.
            // Without one, the asset ids go up
            if (i > 0) & (tag_step == 0) {
                assert(notes[i - 1].asset_id.lt(n.asset_id), "the same card twice");
            }
        }
    }
}

/// a plain binary Poseidon2 tree, empty leaves are 0
fn set_to_root(index: Field, siblings: [Field; SET_DEPTH], leaf: Field) -> Field {
    let bits: [bool; SET_DEPTH] = index.to_le_bits();
    let mut node = leaf;
    for i in 0..SET_DEPTH {
        let (left, right) = if bits[i] { (siblings[i], node) } else { (node, siblings[i]) };
        node = Poseidon2::hash([left, right], 2);
    }
    node
}

/// copied from ../circuits/src/merkle.nr: lean IMT, hoisted levels skip. edge_index must come from a trusted source
fn leaf_and_index_to_root(
    index: Field,
    siblings: [Field; MAX_TREE_DEPTH],
    leaf: Field,
    edge_index: Field,
) -> Field {
    let index_bits: [bool; MAX_TREE_DEPTH] = index.to_le_bits();
    let edge_bits: [bool; MAX_TREE_DEPTH] = edge_index.to_le_bits();
    let mut on_edge: [bool; MAX_TREE_DEPTH] = [false; MAX_TREE_DEPTH];
    let mut eq: bool = true;
    for j in 0..MAX_TREE_DEPTH {
        let i = MAX_TREE_DEPTH - 1 - j;
        eq = eq & (index_bits[i] == edge_bits[i]);
        on_edge[i] = eq;
    }
    let mut node: Field = leaf;
    for i in 0..MAX_TREE_DEPTH {
        let skip: bool = on_edge[i] & !index_bits[i];
        let sibling: Field = siblings[i];
        let (left, right) = if index_bits[i] { (sibling, node) } else { (node, sibling) };
        let hashed: Field = Poseidon2::hash([left, right], 2);
        node = if skip { node } else { hashed };
    }
    node
}
