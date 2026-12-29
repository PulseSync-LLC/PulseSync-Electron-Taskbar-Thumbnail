use std::{cell::RefCell, collections::HashMap};

use napi::{Env, Result};
use windows_sys::Win32::Foundation::HWND;

use crate::{bitmap::Bitmap, dwm};

type Key = (usize, usize);

thread_local! {
    static WINDOWS: RefCell<HashMap<Key, Option<Bitmap>>> = RefCell::new(HashMap::new());
}

#[cfg(not(test))]
pub fn initialize(env: Env) -> Result<()> {
    env.add_env_cleanup_hook(env.raw() as usize, |environment| {
        WINDOWS.with(|windows| windows.borrow_mut().retain(|key, _| key.0 != environment));
    })?;
    Ok(())
}

pub fn release(env: Env, hwnd: HWND) {
    WINDOWS.with(|windows| {
        windows
            .borrow_mut()
            .remove(&(env.raw() as usize, hwnd as usize))
    });
}

pub fn thumbnail(
    env: Env,
    hwnd: HWND,
    data: &[u8],
    width: u32,
    height: u32,
    rgba: bool,
) -> Result<()> {
    let key = (env.raw() as usize, hwnd as usize);
    // DWM may synchronously reenter the window hooks. Keep the bitmap outside the cache
    // until the call returns, and respect any intervening release or replacement.
    let cached = WINDOWS.with(|windows| windows.borrow_mut().remove(&key).flatten());
    let mut bitmap = match cached {
        Some(bitmap) if bitmap.width == width && bitmap.height == height => bitmap,
        _ => Bitmap::new(width, height)?,
    };
    bitmap.update(data, rgba);
    WINDOWS.with(|windows| windows.borrow_mut().insert(key, None));
    let result = dwm::thumbnail(hwnd, bitmap.handle);
    WINDOWS.with(|windows| {
        let mut windows = windows.borrow_mut();
        if matches!(windows.get(&key), Some(None)) {
            if result.is_ok() {
                windows.insert(key, Some(bitmap));
            } else {
                windows.remove(&key);
            }
        }
    });
    result
}
