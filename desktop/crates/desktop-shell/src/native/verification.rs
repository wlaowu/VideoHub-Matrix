//! Isolated native acceptance builds cannot fall back to a user's application directory.
use std::{
    io,
    path::{Path, PathBuf},
};

pub(crate) fn paths() -> io::Result<(PathBuf, PathBuf)> {
    let supplied = std::env::var_os("VIDEO_PUBLISHER_VERIFICATION_ROOT").ok_or_else(|| {
        io::Error::other("native verification requires its isolated artifact directory")
    })?;
    let boundary = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../artifacts/native-desktop");
    let supplied = PathBuf::from(supplied);
    for path in [&boundary, &supplied] {
        super::secure::reject_link(path).map_err(|_| {
            io::Error::other("native verification cannot follow linked directories")
        })?;
    }
    let allowed = boundary.canonicalize()?;
    let root = supplied.canonicalize()?;
    if root.parent() != Some(allowed.as_path())
        || !root
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.len() == 32 && n.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        return Err(io::Error::other(
            "native verification directory must be one owned run under artifacts/native-desktop",
        ));
    }
    super::secure::reject_link(&root)
        .map_err(|_| io::Error::other("native verification cannot follow linked directories"))?;
    Ok((root.join("app-data"), root.join("output")))
}
