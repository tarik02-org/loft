use tokio::sync::Semaphore;

/// `WINDOW` in `ProgramRpcs.ts`: so much of a stream may be on its way that nobody has read yet.
const WINDOW: usize = 2 * 1024 * 1024;
/// The most that goes out as one. What else is said has its turn after each.
pub const PIECE: usize = 256 * 1024;

/// How much more of a stream Loft can take.
pub struct Window(Semaphore);

impl Default for Window {
    fn default() -> Self {
        Self(Semaphore::new(WINDOW))
    }
}

impl Window {
    /// Waits until there is room for so many bytes. More than the whole window at once has to wait for all of it.
    pub async fn take(&self, bytes: usize) {
        let bytes = u32::try_from(bytes.min(WINDOW)).unwrap_or(u32::MAX);
        if let Ok(room) = self.0.acquire_many(bytes).await {
            room.forget();
        }
    }

    /// Loft has read so many.
    pub fn taken(&self, bytes: i64) {
        let missing = WINDOW.saturating_sub(self.0.available_permits());
        self.0.add_permits(usize::try_from(bytes).unwrap_or(0).min(missing));
    }
}
