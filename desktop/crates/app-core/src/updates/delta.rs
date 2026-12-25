//! An untrusted VHB1 map can only suggest byte ranges of the pinned installer.
//! No path, URL, command, or new trust root is ever taken from it.
use super::{Artifact, MAX_PACKAGE_BYTES};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io::{self, Read},
};

#[cfg(test)]
mod tests;

const MIN: usize = 16 * 1024;
const MAX: usize = 128 * 1024;
const RECORD: usize = 36;
const GEAR: [u32; 256] = {
    let mut table = [0; 256];
    let mut seed = 0x9e3779b9_u32;
    let mut i = 0;
    while i < table.len() {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        table[i] = seed;
        i += 1;
    }
    table
};

pub fn max_index_bytes(size: u64) -> usize {
    (size.min(MAX_PACKAGE_BYTES).div_ceil(MIN as u64) as usize + 1) * RECORD
}

type Block = (usize, [u8; 32]);

fn records<'a>(index: &'a [u8], target: &Artifact) -> Option<&'a [[u8; RECORD]]> {
    if !(1..=MAX_PACKAGE_BYTES).contains(&target.size)
        || index.len() > max_index_bytes(target.size)
        || index.len() < 2 * RECORD
        || !index.len().is_multiple_of(RECORD)
        || &index[..4] != b"VHB1"
        || !target
            .sha256
            .bytes()
            .eq(index[4..RECORD].iter().flat_map(|b| {
                const HEX: &[u8] = b"0123456789abcdef";
                [HEX[(b >> 4) as usize], HEX[(b & 15) as usize]]
            }))
    {
        return None;
    }
    let bytes = index[RECORD..].as_chunks::<RECORD>().0;
    let mut remaining = target.size;
    for block in bytes {
        let size = u32::from_le_bytes(block[..4].try_into().ok()?) as u64;
        remaining = remaining.checked_sub(size)?;
        if size == 0 || size > MAX as u64 || (size < MIN as u64 && remaining > 0) {
            return None;
        }
    }
    (remaining == 0).then_some(bytes)
}

fn scan(
    base: impl Read,
    expected: &str,
    cancelled: impl Fn() -> bool,
) -> io::Result<HashMap<Block, u64>> {
    let mut input = base.take(MAX_PACKAGE_BYTES + 1);
    let mut full = Sha256::new();
    let mut offsets = HashMap::new();
    let mut buffer = vec![0; MAX];
    let mut block = Vec::with_capacity(MAX);
    let mut position = 0;
    let mut hash = 0_u32;
    loop {
        if cancelled() {
            return Err(io::ErrorKind::Interrupted.into());
        }
        let n = input.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        full.update(&buffer[..n]);
        for &byte in &buffer[..n] {
            block.push(byte);
            hash = (hash << 1).wrapping_add(GEAR[byte as usize]);
            if block.len() == MAX || (block.len() >= MIN && hash & 32767 == 0) {
                offsets.insert((block.len(), Sha256::digest(&block).into()), position);
                position += block.len() as u64;
                block.clear();
                hash = 0;
            }
        }
    }
    if position + block.len() as u64 > MAX_PACKAGE_BYTES
        || format!("{:x}", full.finalize()) != expected
    {
        return Err(io::ErrorKind::InvalidData.into());
    }
    if !block.is_empty() {
        offsets.insert((block.len(), Sha256::digest(&block).into()), position);
    }
    Ok(offsets)
}

#[derive(Debug)]
pub struct Span {
    pub start: u64,
    pub end: u64,
    /// Offset in the old installer. None means fetch this exact HTTP interval.
    pub source: Option<u64>,
}

#[derive(Debug)]
pub struct Plan {
    spans: Vec<Span>,
    transfer: u64,
}

impl Plan {
    pub fn build(
        index: &[u8],
        target: &Artifact,
        base: impl Read,
        base_hash: &str,
        cancelled: impl Fn() -> bool,
    ) -> io::Result<Option<Self>> {
        let bytes = records(index, target).ok_or(io::ErrorKind::InvalidData)?;
        let offsets = scan(base, base_hash, cancelled)?;
        let mut spans: Vec<Span> = Vec::new();
        let mut start = 0;
        for entry in bytes {
            let size = u32::from_le_bytes(entry[..4].try_into().expect("record length")) as usize;
            let source = offsets
                .get(&(size, entry[4..].try_into().expect("record hash")))
                .copied();
            let end = start + size as u64;
            if let Some(last) = spans.last_mut()
                && last.source.map(|pos| pos + (start - last.start)) == source
            {
                last.end = end;
            } else {
                spans.push(Span { start, end, source });
            }
            start = end;
        }
        let remote = spans.iter().filter(|s| s.source.is_none());
        let requests = remote.clone().count();
        let transfer = remote.map(|s| s.end - s.start).sum::<u64>();
        // Bound random I/O and avoid doing extra work for a marginal saving.
        if !(1..=48).contains(&requests)
            || spans.len() > 256
            || (transfer + index.len() as u64) * 10 >= target.size * 9
        {
            return Ok(None);
        }
        Ok(Some(Self { spans, transfer }))
    }

    pub fn spans(&self) -> &[Span] {
        &self.spans
    }
    pub fn transfer(&self) -> u64 {
        self.transfer
    }
    pub fn transferred(&self, prefix: u64) -> u64 {
        self.spans
            .iter()
            .filter(|s| s.source.is_none())
            .map(|s| prefix.min(s.end).saturating_sub(s.start))
            .sum()
    }
}
