const EventEmitter = require('events');
const { Signature, CLIENT_SIGNATURES } = require('./VSServerCommand');

// 시그니처별 등록 클라이언트 목록 (명세 02 §4.3a)
const clientsBySignature = new Map();
for (const signature of CLIENT_SIGNATURES) {
    clientsBySignature.set(signature, new Set());
}

// 접속한 모든 클라이언트 (등록 전 포함). 연결 체크(ping)에 쓴다.
const connections = new Set();

// 'registered'(client): client.registered를 보낸 직후 발생 (명세 01 §5.5, 치지직 상태 1회 전송에 쓴다)
// 'controllerLost': 등록된 41의 연결이 닫힘 (방송 정보 조회를 멈춘다, 명세 01 §5.6.4)
// 'broadcastRequest'(type, data): 41의 broadcast.category.search·broadcast.apply (검사 통과 후)
// 'shutdown': 허용된 server.shutdown을 받았거나 컨트롤러 부재 자동 종료 시간이 지났을 때 발생
//             (명세 02 §2.6b, §5.9.4, 진입점이 종료 순서를 실행한다)
const serverEvents = new EventEmitter();

// 서버 전체 연결 번호 (§5.5c, §5.5c-1). 연결이 끊겨도 줄이거나 재사용하지 않는다.
let lastConnectionIndex = 0;

function NextConnectionIndex() {
    lastConnectionIndex += 1;
    return lastConnectionIndex;
}

// 등록된 연결 중 41을 뺀 목록, 연결 번호 오름차순 (§5.10.2, §5.10.4)
function GetClientList() {
    const list = [];
    for (const [signature, clients] of clientsBySignature) {
        if (signature === Signature.CONTROLLER) continue;
        for (const client of clients) list.push(client);
    }
    return list.sort((a, b) => a.index - b.index);
}

function AddRegistered(client) {
    const list = clientsBySignature.get(client.signature);
    if (list) list.add(client);
}

function RemoveClient(client) {
    connections.delete(client);
    if (client.signature === null) return;
    const list = clientsBySignature.get(client.signature);
    if (list) list.delete(client);
}

// 목적지로 등록된 클라이언트 모두. 묶음은 없다 (§4.1)
function GetTargets(to) {
    return clientsBySignature.get(to) || [];
}

module.exports = { connections, serverEvents, NextConnectionIndex, AddRegistered, RemoveClient, GetTargets, GetClientList };
