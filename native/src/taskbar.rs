use napi::{Error, Result, Status};
use windows::{
    core::w,
    Win32::{
        Foundation::HWND,
        System::{
            Com::{
                CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
                COINIT_APARTMENTTHREADED,
            },
            Threading::GetCurrentThreadId,
        },
        UI::{
            Shell::{ITaskbarList4, TaskbarList, STPF_USEAPPPEEKALWAYS},
            WindowsAndMessaging::{GetWindowThreadProcessId, RegisterWindowMessageW},
        },
    },
};
use windows_sys::Win32::Foundation::HWND as RawHwnd;

fn ui_window(handle: RawHwnd) -> Result<HWND> {
    let hwnd = HWND(handle);
    let mut process = 0;
    // SAFETY: the OS validates the HWND and writes the process ID synchronously.
    let owned = unsafe {
        GetWindowThreadProcessId(hwnd, Some(&mut process)) == GetCurrentThreadId()
            && process == std::process::id()
    };
    if !owned {
        return Err(Error::new(
            Status::InvalidArg,
            "Expected a live HWND owned by the calling UI thread",
        ));
    }
    Ok(hwnd)
}

fn check<T>(operation: &str, result: windows::core::Result<T>) -> Result<T> {
    result.map_err(|error| {
        Error::from_reason(format!(
            "{operation} failed (HRESULT 0x{:08X})",
            error.code().0
        ))
    })
}

struct Apartment;

impl Drop for Apartment {
    fn drop(&mut self) {
        // SAFETY: this guard balances one successful initialization on this thread.
        unsafe { CoUninitialize() };
    }
}

fn with_taskbar(action: impl FnOnce(&ITaskbarList4) -> Result<()>) -> Result<()> {
    // SAFETY: the synchronous call stays on Electron's UI thread. The interface
    // drops before the apartment guard, including on failure. S_FALSE also
    // requires CoUninitialize when Electron already initialized this apartment.
    unsafe {
        check(
            "CoInitializeEx",
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok(),
        )?;
        let _apartment = Apartment;
        let list: ITaskbarList4 = check(
            "CoCreateInstance(ITaskbarList4)",
            CoCreateInstance(&TaskbarList, None, CLSCTX_INPROC_SERVER),
        )?;
        check("HrInit", list.HrInit())?;
        action(&list)
    }
}

pub fn register(tab: RawHwnd, main: RawHwnd) -> Result<()> {
    if tab == main {
        return Err(Error::new(
            Status::InvalidArg,
            "Tab and main HWNDs must differ",
        ));
    }
    let (tab, main) = (ui_window(tab)?, ui_window(main)?);
    with_taskbar(|list| {
        // SAFETY: the caller supplies live window handles. The shell validates
        // them synchronously and the interface belongs to the calling thread.
        unsafe {
            check("RegisterTab", list.RegisterTab(tab, main))?;
            let configured = check(
                "SetTabProperties",
                list.SetTabProperties(tab, STPF_USEAPPPEEKALWAYS),
            )
            .and_then(|()| check("SetTabOrder", list.SetTabOrder(tab, HWND::default())))
            .and_then(|()| check("SetTabActive", list.SetTabActive(tab, main, 0)));
            if let Err(error) = configured {
                if let Err(rollback) = check("UnregisterTab", list.UnregisterTab(tab)) {
                    return Err(Error::from_reason(format!(
                        "{error}; rollback failed: {rollback}"
                    )));
                }
                return Err(error);
            }
            Ok(())
        }
    })
}

pub fn unregister(tab: RawHwnd) -> Result<()> {
    let tab = ui_window(tab)?;
    // SAFETY: the shell validates this handle synchronously on the calling thread.
    with_taskbar(|list| check("UnregisterTab", unsafe { list.UnregisterTab(tab) }))
}

pub fn button_created_message() -> Result<u32> {
    // SAFETY: w! supplies a static, null-terminated UTF-16 string.
    let message = unsafe { RegisterWindowMessageW(w!("TaskbarButtonCreated")) };
    if message == 0 {
        return Err(Error::from_reason(format!(
            "RegisterWindowMessageW(TaskbarButtonCreated) failed: {}",
            std::io::Error::last_os_error()
        )));
    }
    Ok(message)
}
