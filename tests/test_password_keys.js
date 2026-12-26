import {passwordKeys} from '../extension/passwordKeys.js';

function check(text, source, expected) {
    if (JSON.stringify(passwordKeys(text, source)) !== JSON.stringify(expected))
        throw new Error('Unexpected keyboard sequence');
}
check('Qz9@! +', 'us', [[42, 16], [44], [10], [42, 3], [42, 2], [57], [42, 13]]);
check('Ёж3№,/', 'ru', [[42, 41], [39], [4], [42, 4], [42, 53], [42, 43]]);
check('abcЯ', 'us', null);
check('abc', 'ru', null);
check('123', 'de', null);
check('abc\n', 'us', null);
check('test\t', 'us', null);
check('', 'us', null);
for (let code = 32; code <= 126; code++) {
    if (!passwordKeys(String.fromCharCode(code), 'us'))
        throw new Error('US keyboard missing printable ASCII');
}
