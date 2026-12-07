export class TeamStreamError extends Error {
  constructor(message, status = 422, code = "stream_invalid_request") {
    super(message);
    this.status = status;
    this.code = code;
  }
}
