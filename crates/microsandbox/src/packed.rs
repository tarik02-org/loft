//! The file of a machine that sleeps: a `tar` as it is, or compressed with Zstandard. Microsandbox looks itself which it
//! is, and packs and unpacks without having both at once.

use std::io::{self, Read};
use std::path::Path;

use async_compression::tokio::bufread::ZstdDecoder;
use tokio::io::BufReader;

/// With what Zstandard begins.
const MAGIC: &[u8] = &[0x28, 0xb5, 0x2f, 0xfd];
/// Read at once, in bytes.
const PIECE: usize = 1024 * 1024;

pub fn is_packed(file: &Path) -> io::Result<bool> {
    let mut first = Vec::new();
    std::fs::File::open(file)?
        .take(MAGIC.len() as u64)
        .read_to_end(&mut first)?;
    Ok(first == MAGIC)
}

/// How large a compressed one is once it is unpacked, in bytes, which nothing in it says. Fails if it isn't whole.
pub async fn unpacked(file: &Path) -> io::Result<u64> {
    let file = BufReader::with_capacity(PIECE, tokio::fs::File::open(file).await?);
    tokio::io::copy(&mut ZstdDecoder::new(file), &mut tokio::io::sink()).await
}

#[cfg(test)]
mod tests {
    use async_compression::tokio::write::ZstdEncoder;
    use tokio::io::AsyncWriteExt;

    use super::*;

    #[tokio::test]
    async fn says_how_large_it_is_unpacked_and_whether_it_is_whole() {
        let folder = tempfile::tempdir().unwrap();
        let (plain, packed) = (folder.path().join("plain"), folder.path().join("packed"));
        let content: Vec<u8> = (0..3_000_000_u32).map(|at| at.to_le_bytes()[at as usize % 3]).collect();
        let mut encoder = ZstdEncoder::new(Vec::new());
        encoder.write_all(&content).await.unwrap();
        encoder.shutdown().await.unwrap();
        let small = encoder.into_inner();
        assert!(small.len() < content.len());
        std::fs::write(&plain, &content).unwrap();
        std::fs::write(&packed, &small).unwrap();

        assert!(!is_packed(&plain).unwrap());
        assert!(is_packed(&packed).unwrap());
        assert_eq!(unpacked(&packed).await.unwrap(), 3_000_000);

        std::fs::write(&packed, &small[..small.len() / 2]).unwrap();
        unpacked(&packed).await.unwrap_err();
        std::fs::write(&plain, "").unwrap();
        assert!(!is_packed(&plain).unwrap());
    }
}
