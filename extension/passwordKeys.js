// Linux input key codes for the standard XKB us and ru layouts. Resolve the
// entire sequence before pressing a key. Never change the user's input source.
const PASSWORD_ROWS = [
    [41, '`', '~', 'ё', 'Ё'],
    [2, '1234567890-=', '!@#$%^&*()_+', '1234567890-=', '!"№;%:?*()_+'],
    [16, 'qwertyuiop[]', 'QWERTYUIOP{}', 'йцукенгшщзхъ', 'ЙЦУКЕНГШЩЗХЪ'],
    [30, "asdfghjkl;'", 'ASDFGHJKL:"', 'фывапролджэ', 'ФЫВАПРОЛДЖЭ'],
    [43, '\\', '|', '\\', '/'],
    [44, 'zxcvbnm,./', 'ZXCVBNM<>?', 'ячсмитьбю.', 'ЯЧСМИТЬБЮ,'],
    [57, ' ', '', ' ', ''],
];

export function passwordKeys(text, layout) {
    if (!text || !['us', 'ru'].includes(layout))
        return null;
    const column = layout === 'ru' ? 3 : 1;
    const keys = [];
    for (const character of text) {
        const row = PASSWORD_ROWS.find(r => r[column].includes(character) || r[column + 1].includes(character));
        if (!row)
            return null;
        const shift = row[column + 1].includes(character);
        const code = row[0] + row[column + Number(shift)].indexOf(character);
        keys.push(shift ? [42, code] : [code]);
    }
    return keys;
}
