use super::model::{InputGesture, InputModifier};

pub const INJECTED_EXTRA_INFO: usize = 0x4255_464d;

#[cfg(target_os = "windows")]
mod platform {
    use std::{
        io,
        mem::size_of,
        ptr::null_mut,
        sync::{
            OnceLock,
            atomic::{AtomicBool, AtomicU8, Ordering},
            mpsc,
        },
        thread,
    };

    use tauri::AppHandle;
    use windows_sys::Win32::{
        Foundation::{LPARAM, LRESULT, POINT, WPARAM},
        System::LibraryLoader::GetModuleHandleW,
        UI::{
            Input::KeyboardAndMouse::{
                GetAsyncKeyState, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT,
                KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, KEYEVENTF_SCANCODE, MAPVK_VK_TO_VSC_EX,
                MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
                MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_MOVE,
                MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_VIRTUALDESK,
                MOUSEEVENTF_XDOWN, MOUSEEVENTF_XUP, MOUSEINPUT, MapVirtualKeyW, SendInput,
                VK_CONTROL, VK_LCONTROL, VK_LMENU, VK_LSHIFT, VK_LWIN, VK_MENU, VK_RCONTROL,
                VK_RMENU, VK_RSHIFT, VK_RWIN, VK_SHIFT,
            },
            WindowsAndMessaging::{
                CallNextHookEx, GetMessageW, GetSystemMetrics, KBDLLHOOKSTRUCT, LLKHF_INJECTED,
                LLMHF_INJECTED, MSG, MSLLHOOKSTRUCT, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN,
                SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SetWindowsHookExW, UnhookWindowsHookEx,
                WH_KEYBOARD_LL, WH_MOUSE_LL, WM_KEYDOWN, WM_KEYUP, WM_LBUTTONDOWN, WM_LBUTTONUP,
                WM_MBUTTONDOWN, WM_MBUTTONUP, WM_RBUTTONDOWN, WM_RBUTTONUP, WM_SYSKEYDOWN,
                WM_SYSKEYUP, WM_XBUTTONDOWN, WM_XBUTTONUP, XBUTTON1, XBUTTON2,
            },
        },
    };

    use super::INJECTED_EXTRA_INFO;
    use crate::macro_dispatch::model::{
        InputGesture, InputModifier, MouseButton, modifier_label, normalize_key,
    };

    static APP: OnceLock<AppHandle> = OnceLock::new();
    static KEY_DOWN: [AtomicBool; 256] = [const { AtomicBool::new(false) }; 256];
    static SWALLOWED_KEYS: [AtomicBool; 256] = [const { AtomicBool::new(false) }; 256];
    static SWALLOWED_MOUSE: AtomicU8 = AtomicU8::new(0);
    const POINTER_MOVE_SETTLE_DELAY: std::time::Duration = std::time::Duration::from_millis(20);
    const MOUSE_PRESS_DURATION: std::time::Duration = std::time::Duration::from_millis(25);
    const MOUSE_RELEASE_DELAY: std::time::Duration = std::time::Duration::from_millis(15);
    const DOUBLE_CLICK_GAP: std::time::Duration = std::time::Duration::from_millis(50);

    pub fn install(app: AppHandle) -> Result<(), String> {
        if APP.set(app).is_err() {
            return Ok(());
        }
        let (sender, receiver) = mpsc::sync_channel(1);
        thread::Builder::new()
            .name("macro-dispatch-input-hook".into())
            .spawn(move || run_hook_thread(sender))
            .map_err(|error| format!("启动智能宏输入监听线程失败：{error}"))?;
        receiver
            .recv_timeout(std::time::Duration::from_secs(3))
            .map_err(|_| "等待智能宏输入监听初始化超时".to_string())?
    }

    fn run_hook_thread(sender: mpsc::SyncSender<Result<(), String>>) {
        let module = unsafe { GetModuleHandleW(null_mut()) };
        let keyboard_hook =
            unsafe { SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_proc), module, 0) };
        if keyboard_hook.is_null() {
            let _ = sender.send(Err(format!(
                "注册智能宏键盘监听失败：{}",
                io::Error::last_os_error()
            )));
            return;
        }
        let mouse_hook = unsafe { SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_proc), module, 0) };
        if mouse_hook.is_null() {
            unsafe {
                let _ = UnhookWindowsHookEx(keyboard_hook);
            }
            let _ = sender.send(Err(format!(
                "注册智能宏鼠标监听失败：{}",
                io::Error::last_os_error()
            )));
            return;
        }
        let _ = sender.send(Ok(()));
        let mut message = MSG::default();
        unsafe {
            while GetMessageW(&mut message, null_mut(), 0, 0) > 0 {}
            let _ = UnhookWindowsHookEx(mouse_hook);
            let _ = UnhookWindowsHookEx(keyboard_hook);
        }
    }

    unsafe extern "system" fn keyboard_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code >= 0 {
            let event = unsafe { &*(lparam as *const KBDLLHOOKSTRUCT) };
            if event.flags & LLKHF_INJECTED == 0 {
                let virtual_key = event.vkCode as usize;
                let message = wparam as u32;
                if message == WM_KEYDOWN || message == WM_SYSKEYDOWN {
                    let first_press = virtual_key < KEY_DOWN.len()
                        && !KEY_DOWN[virtual_key].swap(true, Ordering::AcqRel);
                    if first_press
                        && !is_modifier(virtual_key)
                        && let Some(gesture) = key_gesture(event.vkCode)
                        && let Some(app) = APP.get()
                        && crate::macro_dispatch::handle_global_gesture(app, gesture)
                    {
                        SWALLOWED_KEYS[virtual_key].store(true, Ordering::Release);
                        return 1;
                    }
                } else if message == WM_KEYUP || message == WM_SYSKEYUP {
                    let swallowed = virtual_key < SWALLOWED_KEYS.len()
                        && SWALLOWED_KEYS[virtual_key].swap(false, Ordering::AcqRel);
                    if virtual_key < KEY_DOWN.len() {
                        KEY_DOWN[virtual_key].store(false, Ordering::Release);
                    }
                    if swallowed {
                        return 1;
                    }
                }
            }
        }
        unsafe { CallNextHookEx(null_mut(), code, wparam, lparam) }
    }

    unsafe extern "system" fn mouse_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code >= 0 {
            let event = unsafe { &*(lparam as *const MSLLHOOKSTRUCT) };
            if event.flags & LLMHF_INJECTED == 0
                && event.dwExtraInfo != INJECTED_EXTRA_INFO
                && let Some((button, released)) = mouse_button_from_message(wparam as u32, event)
            {
                let bit = mouse_button_bit(button);
                if released {
                    if SWALLOWED_MOUSE.fetch_and(!bit, Ordering::AcqRel) & bit != 0 {
                        return 1;
                    }
                    return unsafe { CallNextHookEx(null_mut(), code, wparam, lparam) };
                }
                let Some(app) = APP.get() else {
                    return unsafe { CallNextHookEx(null_mut(), code, wparam, lparam) };
                };
                let gesture = InputGesture::Mouse {
                    button,
                    modifiers: current_modifiers(),
                };
                if crate::macro_dispatch::handle_global_gesture(app, gesture) {
                    SWALLOWED_MOUSE.fetch_or(bit, Ordering::AcqRel);
                    return 1;
                }
            }
        }
        unsafe { CallNextHookEx(null_mut(), code, wparam, lparam) }
    }

    fn mouse_button_from_message(
        message: u32,
        event: &MSLLHOOKSTRUCT,
    ) -> Option<(MouseButton, bool)> {
        let value = match message {
            WM_LBUTTONDOWN => (MouseButton::Left, false),
            WM_LBUTTONUP => (MouseButton::Left, true),
            WM_RBUTTONDOWN => (MouseButton::Right, false),
            WM_RBUTTONUP => (MouseButton::Right, true),
            WM_MBUTTONDOWN => (MouseButton::Middle, false),
            WM_MBUTTONUP => (MouseButton::Middle, true),
            WM_XBUTTONDOWN | WM_XBUTTONUP => {
                let button = if ((event.mouseData >> 16) & 0xffff) as u16 == XBUTTON1 {
                    MouseButton::X1
                } else {
                    MouseButton::X2
                };
                (button, message == WM_XBUTTONUP)
            }
            _ => return None,
        };
        Some(value)
    }

    fn mouse_button_bit(button: MouseButton) -> u8 {
        match button {
            MouseButton::Left => 1,
            MouseButton::Right => 2,
            MouseButton::Middle => 4,
            MouseButton::X1 => 8,
            MouseButton::X2 => 16,
        }
    }

    fn key_gesture(virtual_key: u32) -> Option<InputGesture> {
        Some(InputGesture::Key {
            key: key_label(virtual_key)?,
            modifiers: current_modifiers(),
        })
    }

    fn key_label(virtual_key: u32) -> Option<String> {
        if (b'A' as u32..=b'Z' as u32).contains(&virtual_key)
            || (b'0' as u32..=b'9' as u32).contains(&virtual_key)
        {
            return Some(char::from_u32(virtual_key)?.to_string());
        }
        let label = match virtual_key {
            0x08 => "Backspace",
            0x09 => "Tab",
            0x0d => "Enter",
            0x1b => "Esc",
            0x20 => "Space",
            0x21 => "PageUp",
            0x22 => "PageDown",
            0x23 => "End",
            0x24 => "Home",
            0x25 => "ArrowLeft",
            0x26 => "ArrowUp",
            0x27 => "ArrowRight",
            0x28 => "ArrowDown",
            0x2d => "Insert",
            0x2e => "Delete",
            0x70..=0x87 => return Some(format!("F{}", virtual_key - 0x6f)),
            _ => return None,
        };
        Some(normalize_key(label))
    }

    fn is_modifier(virtual_key: usize) -> bool {
        matches!(
            virtual_key as u32,
            value
                if value == u32::from(VK_CONTROL)
                    || value == u32::from(VK_LCONTROL)
                    || value == u32::from(VK_RCONTROL)
                    || value == u32::from(VK_MENU)
                    || value == u32::from(VK_LMENU)
                    || value == u32::from(VK_RMENU)
                    || value == u32::from(VK_SHIFT)
                    || value == u32::from(VK_LSHIFT)
                    || value == u32::from(VK_RSHIFT)
                    || value == u32::from(VK_LWIN)
                    || value == u32::from(VK_RWIN)
        )
    }

    fn current_modifiers() -> Vec<InputModifier> {
        let mut modifiers = Vec::new();
        if key_is_down(VK_CONTROL) {
            modifiers.push(InputModifier::Control);
        }
        if key_is_down(VK_MENU) {
            modifiers.push(InputModifier::Alt);
        }
        if key_is_down(VK_SHIFT) {
            modifiers.push(InputModifier::Shift);
        }
        modifiers
    }

    fn key_is_down(key: u16) -> bool {
        unsafe { GetAsyncKeyState(i32::from(key)) as u16 & 0x8000 != 0 }
    }

    pub fn wait_for_gesture_release(gesture: &InputGesture, timeout: std::time::Duration) -> bool {
        let keys = gesture_virtual_keys(gesture);
        let started = std::time::Instant::now();
        while keys.iter().any(|key| key_is_down(*key)) {
            if started.elapsed() >= timeout {
                return false;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
        true
    }

    fn gesture_virtual_keys(gesture: &InputGesture) -> Vec<u16> {
        let mut keys = Vec::new();
        match gesture {
            InputGesture::Mouse { button, modifiers } => {
                keys.push(match button {
                    MouseButton::Left => 0x01,
                    MouseButton::Right => 0x02,
                    MouseButton::Middle => 0x04,
                    MouseButton::X1 => 0x05,
                    MouseButton::X2 => 0x06,
                });
                for modifier in modifiers {
                    keys.push(modifier_virtual_key(*modifier));
                }
            }
            InputGesture::Key { key, modifiers } => {
                if let Some(key) = crate::macro_dispatch::model::virtual_key_code(key) {
                    keys.push(key);
                }
                for modifier in modifiers {
                    keys.push(modifier_virtual_key(*modifier));
                }
            }
        }
        keys
    }

    fn modifier_virtual_key(modifier: InputModifier) -> u16 {
        match modifier {
            InputModifier::Control => VK_CONTROL,
            InputModifier::Alt => VK_MENU,
            InputModifier::Shift => VK_SHIFT,
        }
    }

    pub fn get_cursor_position() -> Result<(i32, i32), String> {
        let mut point = POINT::default();
        let ok = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut point) };
        if ok == 0 {
            Err(format!("读取鼠标坐标失败：{}", io::Error::last_os_error()))
        } else {
            Ok((point.x, point.y))
        }
    }

    pub fn move_cursor(x: i32, y: i32) -> Result<(), String> {
        let ok = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::SetCursorPos(x, y) };
        if ok == 0 {
            Err(format!("移动鼠标失败：{}", io::Error::last_os_error()))
        } else {
            Ok(())
        }
    }

    pub fn click(x: i32, y: i32, button: MouseButton, count: u8) -> Result<(), String> {
        let absolute = absolute_mouse_position(x, y)?;
        move_cursor(x, y)?;
        send_inputs(&[absolute_mouse_move_input(absolute)])?;
        thread::sleep(POINTER_MOVE_SETTLE_DELAY);

        let click_count = count.max(1);
        for index in 0..click_count {
            if let Err(error) = send_inputs(&[mouse_input_at(button, true, Some(absolute))]) {
                release_mouse_best_effort(button);
                return Err(error);
            }
            thread::sleep(MOUSE_PRESS_DURATION);
            if let Err(error) = send_inputs(&[mouse_input_at(button, false, Some(absolute))]) {
                release_mouse_best_effort(button);
                return Err(error);
            }
            if index + 1 < click_count {
                thread::sleep(DOUBLE_CLICK_GAP);
            } else {
                thread::sleep(MOUSE_RELEASE_DELAY);
            }
        }
        Ok(())
    }

    pub fn mouse_button(button: MouseButton) -> Result<(), String> {
        if let Err(error) = send_inputs(&[mouse_input(button, true)]) {
            release_mouse_best_effort(button);
            return Err(error);
        }
        thread::sleep(MOUSE_PRESS_DURATION);
        if let Err(error) = send_inputs(&[mouse_input(button, false)]) {
            release_mouse_best_effort(button);
            return Err(error);
        }
        thread::sleep(MOUSE_RELEASE_DELAY);
        Ok(())
    }

    pub fn send_key(key: &str, modifiers: &[InputModifier]) -> Result<(), String> {
        let key_code = crate::macro_dispatch::model::virtual_key_code(key)
            .ok_or_else(|| format!("不支持的按键：{key}"))?;
        let modifier_codes = modifiers
            .iter()
            .map(|modifier| match modifier {
                InputModifier::Control => 0x11,
                InputModifier::Alt => 0x12,
                InputModifier::Shift => 0x10,
            })
            .collect::<Vec<u16>>();
        let mut inputs = Vec::with_capacity((modifier_codes.len() + 1) * 2);
        for code in &modifier_codes {
            inputs.push(keyboard_input(*code, false));
        }
        inputs.push(keyboard_input(key_code, false));
        inputs.push(keyboard_input(key_code, true));
        for code in modifier_codes.iter().rev() {
            inputs.push(keyboard_input(*code, true));
        }
        send_inputs(&inputs)
    }

    pub fn send_gesture(gesture: &InputGesture) -> Result<(), String> {
        match gesture {
            InputGesture::Mouse { button, modifiers } => {
                let modifier_codes = modifiers
                    .iter()
                    .map(|modifier| match modifier {
                        InputModifier::Control => 0x11,
                        InputModifier::Alt => 0x12,
                        InputModifier::Shift => 0x10,
                    })
                    .collect::<Vec<u16>>();
                let modifier_downs = modifier_codes
                    .iter()
                    .map(|code| keyboard_input(*code, false))
                    .collect::<Vec<_>>();
                if !modifier_downs.is_empty()
                    && let Err(error) = send_inputs(&modifier_downs)
                {
                    release_modifiers_best_effort(&modifier_codes);
                    return Err(error);
                }
                if let Err(error) = send_inputs(&[mouse_input(*button, true)]) {
                    release_modifiers_best_effort(&modifier_codes);
                    return Err(error);
                }
                thread::sleep(MOUSE_PRESS_DURATION);
                if let Err(error) = send_inputs(&[mouse_input(*button, false)]) {
                    release_mouse_best_effort(*button);
                    release_modifiers_best_effort(&modifier_codes);
                    return Err(error);
                }
                release_modifiers_best_effort(&modifier_codes);
                thread::sleep(MOUSE_RELEASE_DELAY);
                Ok(())
            }
            InputGesture::Key { key, modifiers } => send_key(key, modifiers),
        }
    }

    pub fn release_safety() -> bool {
        let inputs = [
            mouse_input(MouseButton::Left, false),
            mouse_input(MouseButton::Right, false),
            mouse_input(MouseButton::Middle, false),
            mouse_input(MouseButton::X1, false),
            mouse_input(MouseButton::X2, false),
            keyboard_input(0x11, true),
            keyboard_input(0x12, true),
            keyboard_input(0x10, true),
        ];
        let sent = unsafe {
            SendInput(
                inputs.len() as u32,
                inputs.as_ptr(),
                size_of::<INPUT>() as i32,
            )
        };
        sent == inputs.len() as u32
    }

    fn mouse_input(button: MouseButton, pressed: bool) -> INPUT {
        mouse_input_at(button, pressed, None)
    }

    fn mouse_input_at(button: MouseButton, pressed: bool, absolute: Option<(i32, i32)>) -> INPUT {
        let (flags, data) = match (button, pressed) {
            (MouseButton::Left, true) => (MOUSEEVENTF_LEFTDOWN, 0),
            (MouseButton::Left, false) => (MOUSEEVENTF_LEFTUP, 0),
            (MouseButton::Right, true) => (MOUSEEVENTF_RIGHTDOWN, 0),
            (MouseButton::Right, false) => (MOUSEEVENTF_RIGHTUP, 0),
            (MouseButton::Middle, true) => (MOUSEEVENTF_MIDDLEDOWN, 0),
            (MouseButton::Middle, false) => (MOUSEEVENTF_MIDDLEUP, 0),
            (MouseButton::X1, true) => (MOUSEEVENTF_XDOWN, XBUTTON1.into()),
            (MouseButton::X1, false) => (MOUSEEVENTF_XUP, XBUTTON1.into()),
            (MouseButton::X2, true) => (MOUSEEVENTF_XDOWN, XBUTTON2.into()),
            (MouseButton::X2, false) => (MOUSEEVENTF_XUP, XBUTTON2.into()),
        };
        let (dx, dy, position_flags) = absolute.map_or((0, 0, 0), |(x, y)| {
            (
                x,
                y,
                MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
            )
        });
        INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx,
                    dy,
                    mouseData: data,
                    dwFlags: flags | position_flags,
                    time: 0,
                    dwExtraInfo: INJECTED_EXTRA_INFO,
                },
            },
        }
    }

    fn absolute_mouse_move_input(absolute: (i32, i32)) -> INPUT {
        INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx: absolute.0,
                    dy: absolute.1,
                    mouseData: 0,
                    dwFlags: MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
                    time: 0,
                    dwExtraInfo: INJECTED_EXTRA_INFO,
                },
            },
        }
    }

    fn absolute_mouse_position(x: i32, y: i32) -> Result<(i32, i32), String> {
        let left = unsafe { GetSystemMetrics(SM_XVIRTUALSCREEN) };
        let top = unsafe { GetSystemMetrics(SM_YVIRTUALSCREEN) };
        let width = unsafe { GetSystemMetrics(SM_CXVIRTUALSCREEN) };
        let height = unsafe { GetSystemMetrics(SM_CYVIRTUALSCREEN) };
        if width <= 1 || height <= 1 {
            return Err(format!("读取虚拟桌面尺寸失败：{width}×{height}"));
        }
        Ok((
            normalize_mouse_axis(x, left, width),
            normalize_mouse_axis(y, top, height),
        ))
    }

    fn normalize_mouse_axis(value: i32, origin: i32, extent: i32) -> i32 {
        let max_relative = i64::from(extent) - 1;
        let relative = (i64::from(value) - i64::from(origin)).clamp(0, max_relative);
        ((relative * 65_535 + max_relative / 2) / max_relative) as i32
    }

    fn release_mouse_best_effort(button: MouseButton) {
        let _ = send_inputs(&[mouse_input(button, false)]);
    }

    fn release_modifiers_best_effort(codes: &[u16]) {
        let releases = codes
            .iter()
            .rev()
            .map(|code| keyboard_input(*code, true))
            .collect::<Vec<_>>();
        if !releases.is_empty() {
            let _ = send_inputs(&releases);
        }
    }

    fn keyboard_input(code: u16, key_up: bool) -> INPUT {
        let mapped = unsafe { MapVirtualKeyW(u32::from(code), MAPVK_VK_TO_VSC_EX) };
        let prefix = (mapped >> 8) & 0xff;
        let scan_code = (mapped & 0xff) as u16;
        if scan_code == 0 || prefix == 0xe1 {
            return virtual_key_input(code, key_up);
        }
        let mut flags = KEYEVENTF_SCANCODE;
        if prefix == 0xe0 {
            flags |= KEYEVENTF_EXTENDEDKEY;
        }
        if key_up {
            flags |= KEYEVENTF_KEYUP;
        }
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: 0,
                    wScan: scan_code,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: INJECTED_EXTRA_INFO,
                },
            },
        }
    }

    fn virtual_key_input(code: u16, key_up: bool) -> INPUT {
        let mut flags = if is_extended_key(code) {
            KEYEVENTF_EXTENDEDKEY
        } else {
            0
        };
        if key_up {
            flags |= KEYEVENTF_KEYUP;
        }
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: code,
                    wScan: 0,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: INJECTED_EXTRA_INFO,
                },
            },
        }
    }

    fn is_extended_key(code: u16) -> bool {
        matches!(
            code,
            0x21 | 0x22 | 0x23 | 0x24 | 0x25 | 0x26 | 0x27 | 0x28 | 0x2d | 0x2e
        )
    }

    fn send_inputs(inputs: &[INPUT]) -> Result<(), String> {
        let sent = unsafe {
            SendInput(
                inputs.len() as u32,
                inputs.as_ptr(),
                size_of::<INPUT>() as i32,
            )
        };
        if sent == inputs.len() as u32 {
            Ok(())
        } else {
            Err(format!(
                "SendInput 仅发送了 {sent}/{} 个输入：{}；可能受管理员权限/UIPI 限制",
                inputs.len(),
                io::Error::last_os_error()
            ))
        }
    }

    pub fn gesture_label(gesture: &InputGesture) -> String {
        match gesture {
            InputGesture::Mouse { button, modifiers } => modifiers
                .iter()
                .map(|modifier| modifier_label(*modifier))
                .chain(std::iter::once(mouse_button_label(*button)))
                .collect::<Vec<_>>()
                .join("+"),
            InputGesture::Key { key, modifiers } => modifiers
                .iter()
                .map(|modifier| modifier_label(*modifier))
                .chain(std::iter::once(key.as_str()))
                .collect::<Vec<_>>()
                .join("+"),
        }
    }

    pub fn mouse_button_label(button: MouseButton) -> &'static str {
        match button {
            MouseButton::Left => "鼠标左键",
            MouseButton::Right => "鼠标右键",
            MouseButton::Middle => "鼠标中键",
            MouseButton::X1 => "鼠标侧键 1",
            MouseButton::X2 => "鼠标侧键 2",
        }
    }

    #[cfg(test)]
    mod tests {
        use super::normalize_mouse_axis;

        #[test]
        fn normalizes_virtual_desktop_coordinates() {
            assert_eq!(normalize_mouse_axis(0, 0, 1920), 0);
            assert_eq!(normalize_mouse_axis(1919, 0, 1920), 65_535);
            assert_eq!(normalize_mouse_axis(-1920, -1920, 1920), 0);
            assert_eq!(normalize_mouse_axis(-1, -1920, 1920), 65_535);
        }

        #[test]
        fn clamps_coordinates_to_virtual_desktop_bounds() {
            assert_eq!(normalize_mouse_axis(-50, 0, 1920), 0);
            assert_eq!(normalize_mouse_axis(2500, 0, 1920), 65_535);
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod platform {
    use super::super::model::{InputGesture, InputModifier, MouseButton};

    pub fn install(_app: tauri::AppHandle) -> Result<(), String> {
        Err("智能宏仅支持 Windows".into())
    }

    pub fn get_cursor_position() -> Result<(i32, i32), String> {
        Err("当前平台不支持读取鼠标坐标".into())
    }

    pub fn move_cursor(_x: i32, _y: i32) -> Result<(), String> {
        Err("当前平台不支持移动鼠标".into())
    }

    pub fn click(_x: i32, _y: i32, _button: MouseButton, _count: u8) -> Result<(), String> {
        Err("当前平台不支持鼠标点击".into())
    }

    pub fn mouse_button(_button: MouseButton) -> Result<(), String> {
        Err("当前平台不支持鼠标按键".into())
    }

    pub fn send_key(_key: &str, _modifiers: &[InputModifier]) -> Result<(), String> {
        Err("当前平台不支持键盘输入".into())
    }

    pub fn send_gesture(_gesture: &InputGesture) -> Result<(), String> {
        Err("当前平台不支持发送前置宏动作".into())
    }

    pub fn wait_for_gesture_release(
        _gesture: &InputGesture,
        _timeout: std::time::Duration,
    ) -> bool {
        false
    }

    pub fn release_safety() -> bool {
        false
    }

    pub fn gesture_label(_gesture: &InputGesture) -> String {
        String::new()
    }

    pub fn mouse_button_label(_button: MouseButton) -> &'static str {
        ""
    }
}

pub use platform::{
    click, gesture_label, get_cursor_position, install, mouse_button, move_cursor, release_safety,
    send_gesture, send_key, wait_for_gesture_release,
};

#[allow(dead_code)]
fn _assert_gesture_default_is_normalized(gesture: &InputGesture) -> bool {
    matches!(
        gesture,
        InputGesture::Mouse {
            modifiers,
            ..
        } | InputGesture::Key { modifiers, .. } if modifiers
            .iter()
            .all(|modifier| matches!(
                modifier,
                InputModifier::Control | InputModifier::Alt | InputModifier::Shift
            ))
    )
}
