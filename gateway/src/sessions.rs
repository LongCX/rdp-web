//! A browser that vanished (network changed, computer asleep) looks merely silent for a while, and
//! some RDP servers accept no one else meanwhile. So when the same browser connects to the same
//! machine again, its earlier connection is closed first.

use crate::config::Machine;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tokio::sync::Notify;

#[derive(Clone)]
pub struct Session {
    pub machine: Machine,
    /// Only for the log.
    pub who: String,
    replaced: Arc<Notify>,
}

impl Session {
    pub async fn replaced(&self) {
        self.replaced.notified().await;
    }
}

#[derive(Default)]
pub struct Sessions(Mutex<HashMap<(String, u16, String), Arc<Notify>>>);

impl Sessions {
    /// `browser` is a random name that the page keeps; without one nothing is replaced.
    pub fn start(&self, machine: Machine, who: String, browser: Option<String>) -> Session {
        let replaced = Arc::new(Notify::new());
        if let Some(browser) = browser {
            let mut all = self.0.lock().unwrap();
            all.retain(|_, n| Arc::strong_count(n) > 1); // ended
            let key = (machine.host.clone(), machine.port, browser);
            if let Some(old) = all.insert(key, replaced.clone()) {
                old.notify_one();
            }
        }
        Session { machine, who, replaced }
    }
}
