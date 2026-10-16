pub mod error;
pub mod handler;
pub mod repository;
pub mod routes;
pub mod service;
pub mod types;

#[cfg(test)]
mod tests;

pub use routes::router;
