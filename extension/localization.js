export const INTERFACE_LANGUAGES = [
    ['en', 'English'],
    ['ru', 'Русский'],
];

const RUSSIAN = {
    'Device access denied': 'Нет доступа к устройству',
    'Unsupported touchpad or missing multitouch': 'Тачпад не поддерживается или нет мультитача',
    'Disabled by GNOME': 'Отключено в GNOME',
    'Touchpad': 'Тачпад',
    'Hold the bottom-right corner': 'Удержание правого нижнего угла',
    'Hold two fingers still': 'Удержание двух пальцев',
    'Uses the long press duration with a minimum of 300 ms.':
        'Используется общая длительность удержания, минимум 300 мс.',
    'Touchpad status': 'Состояние тачпада',
    'active': 'работает',
    'two-finger hold only': 'только удержание двух пальцев',
    'connecting…': 'подключение…',
    'waiting for a touchpad': 'ожидание тачпада',
    'touchpad unavailable': 'тачпад недоступен',
    'Interface language': 'Язык интерфейса',
    'Mouse': 'Мышь',
    'After Paste': 'После вставки',
    'Input Service': 'Служба ввода',
    'Input device': 'Устройство ввода',
    'Enable extension': 'Включить расширение',
    'Use the panel switch to turn on the extension for this session.':
        'Активировать расширение для текущего сеанса.',
    'Long press duration': 'Длительность удержания',
    'Milliseconds': 'Миллисекунды',
    'Mouse movement tolerance': 'Допуск перемещения мыши',
    'Determines how far the mouse can move during a right-click hold.': 'Допустимое смещение мыши до открытия меню.',
    'Physical mouse': 'Устройство мыши',
    'Automatic': 'Автоматически',
    'Previously selected mouse': 'Ранее выбранная мышь',
    'Input Service is unavailable.': 'Служба ввода недоступна.',
    'Select the USB or Bluetooth mouse to capture.': 'Выберите USB или Bluetooth мышь для перехвата.',
    'Waiting for a USB or Bluetooth mouse.': 'Ожидание USB или Bluetooth мыши.',
    'Delay after paste': 'Задержка после вставки',
    'Autostart': 'Автозапуск',
    'Enable extension automatically at GNOME login.': 'Включать расширение при входе в GNOME.',
    'Debug logging': 'Отладочный журнал',
    'Log mouse gestures and paste diagnostics to the journal.':
        'Записывать в журнал события мыши и диагностику вставки.',

    'sudo password': 'Пароль sudo',
    'Show password': 'Показать пароль',
    'Hide password': 'Скрыть пароль',
    'Save': 'Сохранить',
    'Delete': 'Удалить',
    'Password saved': 'Пароль сохранён',
    'No password saved': 'Пароль не сохранён',
    'Could not access GNOME Keyring': 'Нет доступа к связке ключей GNOME',
    'Sudo paste': 'Вставить sudo',
    'Check the keyboard layout, Caps Lock and modifier keys.':
        'Проверьте раскладку, Caps Lock и клавиши-модификаторы.',
    'Password, then Enter': 'Пароль → Enter',
    'Save your sudo password in Settings. Use only at a password prompt.':
        'Сохраните пароль sudo в настройках. Используйте вставку только при запросе пароля.',
    'Copy': 'Копировать',
    'Could not update the clipboard.': 'Не удалось обновить буфер обмена.',
    'No selected text available.': 'Нет доступного выделенного текста.',
    'Copy uses the system text selection, which may come from another window.':
        '«Копировать» берёт выделенный текст из PRIMARY. Он может быть из другого окна.',
    'Paste': 'Вставить',
    'Paste & Enter': 'Вставить & Enter',
    'Chat Paste': 'Вставить в чат',
    'Terminal Paste': 'Вставить в терминал',
    'Settings': 'Настройки',
    'Help': 'Справка',
    'capturing': 'перехват включён',
    'disabled': 'перехват выключен',
    'connecting mouse…': 'подключение мыши…',
    'waiting for a mouse': 'ожидание мыши',
    'cannot capture mouse': 'не удалось перехватить мышь',
    'waiting for an active session': 'ожидание активного сеанса',
    'in use by another client': 'используется другим клиентом',
    'unavailable': 'недоступна',

    'The clipboard has no readable text within the 1 MiB limit.':
        'В буфере обмена нет доступного текста объёмом менее 1 МиБ.',
    'To paste an image, choose Paste or Chat Paste.':
        'Для изображения выберите «Вставить» или «Вставить в чат».',

    'Copy. Paste. Go!': 'Copy. Paste. Go!',
    'Hold the right mouse button, press and hold the bottom-right corner of the touchpad, or rest two fingers on it without pressing.': 'Удерживайте правую кнопку мыши, нажмите и удерживайте правый нижний угол тачпада или задержите на нём два пальца без нажатия.',
    'Ctrl+V, then Enter': 'Ctrl+V → Enter',
    'Ctrl+V, then Ctrl+Enter': 'Ctrl+V → Ctrl+Enter',
    'Ctrl+Shift+V, then Enter': 'Ctrl+Shift+V → Enter',
    'Use the Terminal options in terminal windows. Chat Paste pastes and sends messages in apps that support Ctrl+Enter.':
        'В терминале для вставки используется Ctrl+Shift+V. «Вставить в чат» отправляет сообщение там, где это делает Ctrl+Enter.',
    'Delay after paste sets the wait before Enter or Ctrl+Enter.':
        '«Задержка после вставки» задаёт паузу перед Enter или Ctrl+Enter.',
    'Use Paste or Chat Paste for images. The destination app must support pasting images.':
        'Для изображений используйте «Вставить» или «Вставить в чат». Приложение должно поддерживать вставку изображений.',
    'Version %s': 'Версия %s',
    'Created by BorisWild and Codex': 'Авторы BorisWild и Codex',
    'Close': 'Закрыть',
};

export function createTranslator(settings) {
    return (message, value) => {
        const text = settings.get_string('interface-language') === 'ru' ? RUSSIAN[message] || message : message;
        return value === undefined ? text : text.replace('%s', () => String(value));
    };
}
