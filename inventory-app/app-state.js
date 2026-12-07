// 여러 파일(main.js, ipc/*.js)이 같이 보는 값. 다시 대입되는 것만 여기 둔다.
module.exports = {
  mainWindow: null, // 메인 창
  sortJob: null, // 파일 관리 창 작업 상태 { running, kind, message, startedAt, finishedAt, error }
};
