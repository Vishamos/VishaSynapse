// 비밀 값 입력 도구: node tools/set-secret.js <이름>
// 사용자만 실행한다. (Claude는 실행하지 않음)
// 값은 명령줄 인자로 받지 않는다 (셸 기록에 남지 않게). 입력 중 화면에 표시하지 않는다.
const { loadEnv } = require('../Env');

const ALLOWED_NAMES = new Set(['chzzk_client_secret', 'youtube_client_secret']);
// 터미널에 따라 Ctrl+V가 붙여넣기 대신 제어 문자(\x16)로 들어온다
const CONTROL_CHARS = /[\x00-\x1f\x7f]/;
const GOOGLE_CLIENT_ID_SUFFIX = '.apps.googleusercontent.com';
const INPUT_ERRORS = {
    EMPTY_VALUE: '값이 비어 있습니다',
    CLIENT_ID_GIVEN: 'Client Secret이 아니라 Client ID입니다. Client ID는 config.json의 YouTube.ClientId에 넣으세요',
    CONTROL_CHAR: '붙여넣기가 제대로 되지 않았습니다. 마우스 오른쪽 클릭으로 붙여 넣으세요',
};

function codeError(code) {
    const err = new Error(code);
    err.code = code;
    return err;
}

function readHidden(prompt) {
    return new Promise((resolve, reject) => {
        const stdin = process.stdin;
        if (!stdin.isTTY) {
            reject(codeError('TTY_REQUIRED'));
            return;
        }
        let value = '';
        const cleanup = () => {
            stdin.setRawMode(false);
            stdin.pause();
            stdin.removeListener('data', onData);
            process.stdout.write('\n');
        };
        const onData = (chunk) => {
            for (const ch of chunk) {
                if (ch === '\r' || ch === '\n') { cleanup(); resolve(value.trim()); return; }
                if (ch === '\u0003') { cleanup(); reject(codeError('CANCELLED')); return; }   // Ctrl+C
                if (ch === '\u0008' || ch === '\u007f') { value = value.slice(0, -1); continue; } // Backspace
                value += ch;
            }
        };
        process.stdout.write(prompt);
        stdin.setRawMode(true);
        stdin.setEncoding('utf8');
        stdin.resume();
        stdin.on('data', onData);
    });
}

async function main() {
    const name = process.argv[2];
    if (!ALLOWED_NAMES.has(name)) {
        console.error('사용법: node tools/set-secret.js <이름>');
        console.error(`허용된 이름: ${[...ALLOWED_NAMES].join(', ')}`);
        process.exitCode = 1;
        return;
    }
    if (!loadEnv()) {
        process.exitCode = 1;
        return;
    }

    const SecretStore = require('../Secret/SecretStore');
    const { closePool } = require('../VIshaDB/VSDB');
    try {
        const value = await readHidden(`${name} 값을 붙여 넣고 Enter (화면에 표시되지 않음): `);
        if (!value) throw codeError('EMPTY_VALUE');
        if (CONTROL_CHARS.test(value)) throw codeError('CONTROL_CHAR');
        if (value.endsWith(GOOGLE_CLIENT_ID_SUFFIX)) throw codeError('CLIENT_ID_GIVEN');
        await SecretStore.set(name, value);
        console.log(`저장 완료: ${name} (${value.length}자)`);
    } catch (err) {
        console.error(`저장 실패: ${INPUT_ERRORS[err.code] || err.code || 'UNKNOWN'}`);
        process.exitCode = 1;
    } finally {
        await closePool();
    }
}

main();
