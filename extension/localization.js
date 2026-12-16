export const INTERFACE_LANGUAGES = [
    ['en', 'English'],
    ['ru', 'Русский'],
];

const RUSSIAN = {
    'Interface language': 'Язык интерфейса',
    'Mouse': 'Мышь',
    'After Paste': 'После вставки',
    'Input Service': 'Служба ввода',
    'Enable PasteGo': 'Включить PasteGo',
    'Use the panel switch to enable capture for the current session.':
        'Включайте перехват для текущего сеанса переключателем на панели.',
    'Long press duration': 'Длительность удержания',
    'Milliseconds': 'Миллисекунды',
    'Mouse movement tolerance': 'Допуск перемещения мыши',
    'Relative movement before pointer acceleration and display scaling':
        'Относительное смещение до ускорения указателя и масштабирования экрана',
    'Physical mouse': 'Устройство мыши',
    'Automatic': 'Автоматически',
    'Previously selected mouse': 'Ранее выбранная мышь',
    'Input Service is unavailable.': 'Служба ввода недоступна.',
    'Select the USB or Bluetooth mouse to capture.': 'Выберите USB- или Bluetooth-мышь для перехвата.',
    'Waiting for a USB or Bluetooth mouse.': 'Ожидание USB- или Bluetooth-мыши.',
    'Delay after paste': 'Задержка после вставки',
    'Multiline confirmation': 'Подтверждение многострочной вставки',
    'Ask before pasting multiple lines with Enter or Ctrl+Enter. Control characters always require confirmation.':
        'Запрашивать подтверждение перед вставкой нескольких строк с Enter или Ctrl+Enter. ' +
        'Управляющие символы всегда требуют подтверждения.',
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
    'Review clipboard text': 'Проверка текста из буфера обмена',
    'The clipboard contains control characters.': 'В буфере обмена есть управляющие символы.',
    'The clipboard contains multiple lines.': 'В буфере обмена несколько строк.',
    'After pasting, check the text and any prompts in the original window before sending %s.':
        'После вставки проверьте текст и предупреждения в исходном окне, прежде чем нажать %s.',
    "Don't ask again": 'Больше не спрашивать',
    'Cancel': 'Отмена',
    'Review the paste in the original window.': 'Проверьте вставку в исходном окне.',
    'Send %s': 'Нажать %s',

    'PasteGo Help': 'Справка PasteGo',
    'Hold the right mouse button to open the paste menu.': 'Удерживайте правую кнопку мыши, чтобы открыть меню вставки.',
    'Ctrl+V, then Enter': 'Ctrl+V → Enter',
    'Ctrl+V, then Ctrl+Enter': 'Ctrl+V → Ctrl+Enter',
    'Ctrl+Shift+V, then Enter': 'Ctrl+Shift+V → Enter',
    'Use Terminal commands in terminals. Chat Paste & Go sends a message in apps that use Ctrl+Enter to send.':
        'В терминале для вставки используется Ctrl+Shift+V. «Вставить в чат» отправляет сообщение там, где это делает Ctrl+Enter.',
    ['Delay after paste sets the wait before Enter or Ctrl+Enter. ' +
        'For multiline text and control characters, review the paste before choosing Send Enter or Send Ctrl+Enter. ' +
        '“Don’t ask again” skips the initial prompt for plain multiline text.']:
        '«Задержка после вставки» задаёт паузу. Для нескольких строк или текста с управляющими символами ' +
        'проверьте вставку и выберите «Нажать Enter» или «Нажать Ctrl+Enter». ' +
        '«Больше не спрашивать» скрывает первый запрос для обычного многострочного текста.',
    'Version %s': 'Версия %s',
    'Created by BorisWild and Codex (OpenAI)': 'Авторы BorisWild и Codex (OpenAI)',
    'Close': 'Закрыть',
};

export function createTranslator(settings) {
    return (message, value) => {
        const text = settings.get_string('interface-language') === 'ru' ? RUSSIAN[message] ?? message : message;
        return value === undefined ? text : text.replace('%s', () => String(value));
    };
}
