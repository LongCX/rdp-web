//! Cubic, except that a few lost packets don't slow it down while the delay shows no queue: those
//! were lost to a bad radio link, not to an overfull one.
//!
//! quinn's BBR has the same aim, but overestimates links a hundredfold when the sender often pauses,
//! as remote desktops do. A video then lost most of its packets and came seconds late.

use quinn_proto::{
    RttEstimator,
    congestion::{Controller, ControllerFactory, ControllerMetrics, CubicConfig},
};
use std::{
    any::Any,
    sync::Arc,
    time::{Duration, Instant},
};

/// Bytes that may be on their way before the first answer. With quinn's 12 kB the first picture, of about
/// 120 kB, took two round trips longer: 0.2 s on mobile data. They leave spread over a round trip, not at once.
const FIRST_WINDOW: u64 = 64 * 1024;

pub struct Config;

impl ControllerFactory for Config {
    fn build(self: Arc<Self>, now: Instant, mtu: u16) -> Box<dyn Controller> {
        let mut cubic = CubicConfig::default();
        cubic.initial_window(FIRST_WINDOW);
        Box::new(Tolerant {
            cubic: Arc::new(cubic).build(now, mtu),
            link: Link::default(),
        })
    }
}

struct Tolerant {
    cubic: Box<dyn Controller>,
    link: Link,
}

/// What the recent past says about the cause of a loss.
#[derive(Clone, Default)]
struct Link {
    /// The shortest delay in the last complete round trip, and in the current one.
    recent: Duration,
    current: Option<(Instant, Duration)>,
    shortest: Duration,
    delivered: u64,
    lost: u64,
}

impl Link {
    /// Bytes after which the past counts half.
    const MEMORY: u64 = 500_000;

    fn delivered(&mut self, now: Instant, bytes: u64, delay: Duration, shortest: Duration) {
        self.shortest = shortest;
        self.current = Some(match self.current {
            Some((start, least)) if now.duration_since(start) < shortest => (start, least.min(delay)),
            Some((_, least)) => {
                self.recent = least;
                (now, delay)
            }
            None => (now, delay),
        });
        self.delivered += bytes;
        if self.delivered + self.lost > Self::MEMORY {
            self.delivered /= 2;
            self.lost /= 2;
        }
    }

    fn overfull(&mut self, lost: u64) -> bool {
        self.lost += lost;
        // a queue delays every packet, a radio link only some
        let queue = self.recent > self.shortest.mul_f32(1.25) + Duration::from_millis(30);
        // without lost bytes it is a router that reports congestion
        queue || lost == 0 || self.lost * 10 > self.delivered + self.lost
    }
}

impl Controller for Tolerant {
    fn on_sent(&mut self, now: Instant, bytes: u64, last: u64) {
        self.cubic.on_sent(now, bytes, last);
    }

    fn on_ack(&mut self, now: Instant, sent: Instant, bytes: u64, app_limited: bool, rtt: &RttEstimator) {
        self.link.delivered(now, bytes, now.duration_since(sent), rtt.min());
        self.cubic.on_ack(now, sent, bytes, app_limited, rtt);
    }

    fn on_end_acks(&mut self, now: Instant, in_flight: u64, app_limited: bool, largest: Option<u64>) {
        self.cubic.on_end_acks(now, in_flight, app_limited, largest);
    }

    fn on_congestion_event(&mut self, now: Instant, sent: Instant, persistent: bool, lost: u64) {
        if self.link.overfull(lost) || persistent {
            self.cubic.on_congestion_event(now, sent, persistent, lost);
        }
    }

    fn on_mtu_update(&mut self, mtu: u16) {
        self.cubic.on_mtu_update(mtu);
    }

    fn window(&self) -> u64 {
        self.cubic.window()
    }

    fn metrics(&self) -> ControllerMetrics {
        self.cubic.metrics()
    }

    fn clone_box(&self) -> Box<dyn Controller> {
        Box::new(Self {
            cubic: self.cubic.clone_box(),
            link: self.link.clone(),
        })
    }

    fn initial_window(&self) -> u64 {
        self.cubic.initial_window()
    }

    fn into_any(self: Box<Self>) -> Box<dyn Any> {
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MS: Duration = Duration::from_millis(1);

    /// 20 packets of 5 kB in each of `rounds` round trips over a link of 40 ms.
    fn after(rounds: u32, delay: impl Fn(u32) -> u32) -> Link {
        let (mut link, start) = (Link::default(), Instant::now());
        for i in 0..rounds * 20 {
            link.delivered(start + 2 * i * MS, 5_000, delay(i) * MS, 40 * MS);
        }
        link
    }

    #[test]
    fn tells_noise_from_a_full_link() {
        let mut quiet = after(3, |_| 42);
        assert!(!quiet.overfull(2_000));
        assert!(quiet.overfull(0), "reported by a router");
        assert!(quiet.overfull(50_000), "too much for noise");
        assert!(!after(3, |i| 42 + i % 7 * 20).overfull(2_000), "uneven delay");
        assert!(after(3, |i| 100 + i % 7).overfull(1_200), "queue");
    }

    #[test]
    fn begins_with_a_window_that_holds_a_picture() {
        let begin = Arc::new(Config).build(Instant::now(), 1200);
        assert_eq!((begin.initial_window(), begin.window()), (FIRST_WINDOW, FIRST_WINDOW));
    }

    #[test]
    fn forgets() {
        let mut link = after(1, |_| 42);
        assert!(link.overfull(50_000));
        let start = Instant::now();
        for i in 0..400 {
            link.delivered(start + i * MS, 5_000, 42 * MS, 40 * MS);
        }
        assert!(!link.overfull(2_000));
    }
}
