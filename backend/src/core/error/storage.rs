use thiserror::Error;

#[derive(Error, Debug)]
pub enum StorageError {
    #[error("File exceeds the limit of {0} MB")]
    FileTooLarge(u32),

    #[error("Invalid file format: {0}")]
    InvalidFileType(String),

    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}
