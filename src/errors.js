// HTTP ステータス付きのエラー。ハンドラはこの status をそのままレスポンスに使う
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
