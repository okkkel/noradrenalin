use std::collections::HashMap;
use std::sync::Mutex;
use tokio::sync::broadcast;

/// In-memory fan-out hub for chat messages, keyed by conversation id.
///
/// Wave-0 stub: frozen API, wired to the WebSocket endpoint in wave 1 (agent C).
pub struct ChatHub {
    channels: Mutex<HashMap<String, broadcast::Sender<String>>>,
}

impl ChatHub {
    pub fn new() -> Self {
        Self {
            channels: Mutex::new(HashMap::new()),
        }
    }

    /// Subscribes to messages of a conversation, creating the channel on first use.
    pub fn subscribe(&self, conversation_id: &str) -> broadcast::Receiver<String> {
        let mut channels = self.channels.lock().expect("chat hub mutex poisoned");
        channels
            .entry(conversation_id.to_string())
            .or_insert_with(|| broadcast::channel(128).0)
            .subscribe()
    }

    /// Broadcasts an encoded message frame to all subscribers of a conversation.
    /// Send failures only mean "no active subscribers" and are ignored on purpose.
    pub fn broadcast(&self, conversation_id: &str, message: String) {
        let channels = self.channels.lock().expect("chat hub mutex poisoned");
        if let Some(sender) = channels.get(conversation_id) {
            let _ = sender.send(message);
        }
    }
}

impl Default for ChatHub {
    fn default() -> Self {
        Self::new()
    }
}
