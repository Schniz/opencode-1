//! Detection of storage failures and their user-facing message.

use std::borrow::Cow;
use std::io;

/// The server's readable explanation for a full disk or an exceeded quota.
pub const STORAGE_FULL_MESSAGE: &str = "Storage is full";

/// The actionable message shown for storage failures.
pub const STORAGE_FULL_HINT: &str = "Storage is full. Free up disk space and try again.";

/// Whether `message` is the server's storage-full explanation.
pub fn is_full_message(message: &str) -> bool {
    message.trim() == STORAGE_FULL_MESSAGE
}

/// Maps the server's storage-full message to the actionable hint.
pub fn format_message(message: &str) -> Cow<'_, str> {
    if is_full_message(message) {
        return Cow::Borrowed(STORAGE_FULL_HINT);
    }
    Cow::Borrowed(message)
}

/// Whether an I/O error means the disk or an allocation quota is full.
pub fn is_io_full(error: &io::Error) -> bool {
    // ENOSPC is 28 everywhere; EDQUOT is 69 on macOS and 122 on Linux; Windows reports 39 and 112.
    #[cfg(windows)]
    let numeric = matches!(error.raw_os_error(), Some(39 | 112));
    #[cfg(target_os = "macos")]
    let numeric = matches!(error.raw_os_error(), Some(28 | 69));
    #[cfg(target_os = "linux")]
    let numeric = matches!(error.raw_os_error(), Some(28 | 122));
    #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
    let numeric = matches!(error.raw_os_error(), Some(28));
    numeric || error.kind() == io::ErrorKind::StorageFull
}

/// The storage-full hint for a full disk or quota, else the I/O error's own message.
pub fn format_io_error(error: &io::Error) -> Cow<'_, str> {
    if is_io_full(error) {
        return Cow::Borrowed(STORAGE_FULL_HINT);
    }
    Cow::Owned(error.to_string())
}

/// The storage-full hint for a full disk or quota, else `context: error` (or just the error when `context` is empty).
pub fn format_io_error_with_context(context: &str, error: &io::Error) -> String {
    if is_io_full(error) {
        return STORAGE_FULL_HINT.to_owned();
    }
    if context.is_empty() {
        return error.to_string();
    }
    format!("{context}: {error}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn full_error() -> io::Error {
        #[cfg(windows)]
        let code = 112;
        #[cfg(not(windows))]
        let code = 28;
        io::Error::from_raw_os_error(code)
    }

    #[test]
    fn maps_the_server_storage_message_to_the_hint() {
        assert_eq!(format_message("Storage is full"), STORAGE_FULL_HINT);
        assert_eq!(format_message(" Storage is full\n"), STORAGE_FULL_HINT);
        assert_eq!(format_message("boom"), "boom");
        assert_eq!(format_message(STORAGE_FULL_HINT), STORAGE_FULL_HINT);
    }

    #[test]
    fn detects_full_disks_and_quotas() {
        assert!(is_io_full(&full_error()));
        assert_eq!(format_io_error(&full_error()), STORAGE_FULL_HINT);
        assert!(is_io_full(&io::Error::from(io::ErrorKind::StorageFull)));
        assert_eq!(format_io_error_with_context("Failed to read CLI config", &full_error()), STORAGE_FULL_HINT);
        assert_eq!(
            format_io_error_with_context("Failed to read CLI config", &io::Error::from(io::ErrorKind::NotFound)),
            format!("Failed to read CLI config: {}", io::Error::from(io::ErrorKind::NotFound))
        );
        assert!(!is_io_full(&io::Error::from(io::ErrorKind::NotFound)));
        #[cfg(target_os = "macos")]
        assert!(is_io_full(&io::Error::from_raw_os_error(69)));
        #[cfg(target_os = "linux")]
        assert!(is_io_full(&io::Error::from_raw_os_error(122)));
    }
}
