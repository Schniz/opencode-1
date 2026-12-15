//! Writing to stdout, and how errors end the process.

use opencode_util::error;
use opencode_util::storage;
use std::io::{ErrorKind, Write};

/// Writes to stdout. A downstream reader closing its pipe is a successful exit.
pub fn print(text: &str) -> error::Result<()> {
    let mut stdout = std::io::stdout().lock();
    match stdout.write_all(text.as_bytes()).and_then(|()| stdout.flush()) {
        Err(error) if error.kind() != ErrorKind::BrokenPipe => Err(error.into()),
        _ => Ok(()),
    }
}

/// An error that ends the process with `code` after the handler has reported what happened itself.
#[derive(Debug)]
pub struct Exit(pub u8);

impl std::fmt::Display for Exit {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "exit {}", self.0)
    }
}

impl std::error::Error for Exit {}

/// The exit code for a failed handler: `Exit` keeps its code and prints nothing; any other error prints to
/// stderr and exits 1.
pub fn fail(error: error::Error) -> u8 {
    if let Some(exit) = error.downcast_ref::<Exit>() {
        return exit.0;
    }
    let tag = match error.downcast_ref::<opencode_local::service_config::Error>() {
        Some(opencode_local::service_config::Error::InvalidConfig { .. }) => {
            opencode_local::service_config::INVALID_ERROR_TAG
        }
        _ => error.downcast_ref::<opencode_service::connect::Error>().and_then(|error| error.tag).unwrap_or("Error"),
    };
    eprintln!("{tag}: {}", opencode_tui_ui::terminal_text(&message(&error)));
    1
}

fn message(error: &error::Error) -> String {
    if error.chain().any(|cause| cause.downcast_ref::<std::io::Error>().is_some_and(storage::is_io_full)) {
        return storage::STORAGE_FULL_HINT.to_owned();
    }
    storage::format_message(&format!("{error:#}")).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn storage_full_errors_print_the_hint() {
        let full = std::io::Error::from(std::io::ErrorKind::StorageFull);
        assert_eq!(message(&error::Error::new(full).context("Cannot write")), storage::STORAGE_FULL_HINT);
        assert_eq!(message(&error::Error::new(std::io::Error::from(std::io::ErrorKind::NotFound))), "entity not found");
        assert_eq!(message(&error::Error::msg("Storage is full")), storage::STORAGE_FULL_HINT);
        assert_eq!(message(&error::Error::msg("boom")), "boom");
    }
}
