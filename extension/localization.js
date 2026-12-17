export const INTERFACE_LANGUAGES = [
    ['en', 'English'],
    ['ru', 'Русский'],
];

const RUSSIAN = {
    'Interface language': 'Язык интерфейса',
    'Mouse': 'Мышь',
    'After Paste': 'После вставки',
    'Input Service': 'Служба ввода',
    'Enable Paste&Go': 'Включить Paste&Go',
    'Use the panel switch to enable capture for the current session.':
        'Включайте перехват для текущего сеанса переключателем на панели.',
    'Long press duration': 'Длительность удержания',
    'Milliseconds': 'Миллисекунды',
    'Mouse movement tolerance': 'Допуск перемещения мыши',
    'Determines how far the mouse can move during a right-click hold.':
        'Определяет, насколько можно сдвинуть мышь, пока ждёшь меню Paste&Go',
    'Physical mouse': 'Устройство мыши',
    'Automatic': 'Автоматически',
    'Previously selected mouse': 'Ранее выбранная мышь',
    'Input Service is unavailable.': 'Служба ввода недоступна.',
    'Select the USB or Bluetooth mouse to capture.': 'Выберите USB- или Bluetooth-мышь для перехвата.',
    'Waiting for a USB or Bluetooth mouse.': 'Ожидание USB- или Bluetooth-мыши.',
    'Delay after paste': 'Задержка после вставки',
    'Autostart': 'Автозапуск',
    'Enable capture automatically at GNOME login.': 'Включать перехват при входе в GNOME.',
    'Debug logging': 'Отладочный журнал',
    'Log mouse gestures and paste diagnostics to the journal.':
        'Записывать в журнал события мыши и диагностику вставки.',

    'Paste': 'Вставить',
    'Paste & Enter': 'Вставить + Enter',
    'Chat Paste & Go': 'Вставить в чат',
    'Terminal Paste': 'Вставить в терминал',
    'Terminal Paste & Enter': 'Вставить в терминал + Enter',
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

    'Paste&Go Help': 'Справка Paste&Go',
    'Hold the right mouse button to open the paste menu.': 'Удерживайте правую кнопку мыши, чтобы открыть меню вставки.',
    'Ctrl+V, then Enter': 'Ctrl+V → Enter',
    'Ctrl+V, then Ctrl+Enter': 'Ctrl+V → Ctrl+Enter',
    'Ctrl+Shift+V, then Enter': 'Ctrl+Shift+V → Enter',
    'Use Terminal commands in terminals. Chat Paste & Go sends a message in apps that use Ctrl+Enter to send.':
        'В терминале для вставки используется Ctrl+Shift+V. «Вставить в чат» отправляет сообщение там, где это делает Ctrl+Enter.',
    'Delay after paste sets the wait before Enter or Ctrl+Enter.':
        '«Задержка после вставки» задаёт паузу перед Enter или Ctrl+Enter.',
    'Version %s': 'Версия %s',
    'Created by BorisWild and Codex': 'Авторы BorisWild и Codex',
    'Close': 'Закрыть',
};

export function createTranslator(settings) {
    return (message, value) => {
        const text = settings.get_string('interface-language') === 'ru' ? RUSSIAN[message] ?? message : message;
        return value === undefined ? text : text.replace('%s', () => String(value));
    };
}
