use super::*;
use sha2::{Digest, Sha256};

fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn map(data: &[u8], lengths: &[u32]) -> Vec<u8> {
    let mut index = b"VHB1".to_vec();
    index.extend_from_slice(&Sha256::digest(data));
    let mut pos = 0;
    for len in lengths {
        let end = pos + *len as usize;
        index.extend_from_slice(&len.to_le_bytes());
        index.extend_from_slice(&Sha256::digest(&data[pos..end]));
        pos = end;
    }
    assert_eq!(pos, data.len());
    index
}

fn target(data: &[u8]) -> Artifact {
    Artifact {
        url: String::new(),
        signature: String::new(),
        size: data.len() as u64,
        sha256: hash(data),
    }
}

#[test]
fn server_vector_reuses_shifted_blocks_and_counts_only_http_bytes() {
    let base: Vec<u8> = (0..12000)
        .flat_map(|i| Sha256::digest(i.to_string().as_bytes()))
        .collect();
    let lengths = [131072, 58379, 24297, 31264, 48890, 90098];
    assert_eq!(
        hash(&map(&base, &lengths)),
        "00504ec20e56de5ed5ae2c4d1cfab8fc31a1fa9a090679a610afa49aaeb15094"
    );
    let mut data = base[131072..].to_vec();
    data.extend([21; 19]);
    let index = map(&data, &[58379, 24297, 31264, 48890, 90098, 19]);
    let delta = Plan::build(&index, &target(&data), &base[..], &hash(&base), || false)
        .unwrap()
        .unwrap();
    assert_eq!(delta.spans().len(), 2);
    assert_eq!(delta.spans()[0].source, Some(131072));
    assert_eq!(delta.transfer(), 19);
    assert_eq!(delta.transferred(data.len() as u64 - 9), 10);
    assert_eq!(delta.transferred(1000), 0);
}

#[test]
fn invalid_index_wrong_base_and_unprofitable_download_do_not_produce_a_plan() {
    let base = vec![1; 131072];
    let mut data = base.clone();
    data.extend([4; 50]);
    let index = map(&data, &[131072, 50]);
    let plan = |bytes: &[u8], base_hash: &str| {
        Plan::build(bytes, &target(&data), &base[..], base_hash, || false)
    };
    assert!(plan(&index, &hash(&base)).unwrap().is_some());
    assert!(plan(&index, &hash(&data)).is_err());
    for idx in [0, 4, 36, 72] {
        let mut bad = index.clone();
        bad[idx] ^= 1;
        assert!(plan(&bad, &hash(&base)).is_err());
    }
    let mut unmatched = index.clone();
    unmatched[40] ^= 1;
    assert!(plan(&unmatched, &hash(&base)).unwrap().is_none());
    for end in [0, 4, 36, 72, index.len() - 1] {
        assert!(plan(&index[..end], &hash(&base)).is_err());
    }
    assert!(Plan::build(&index, &target(&data), &base[..], &hash(&base), || true).is_err());
}
