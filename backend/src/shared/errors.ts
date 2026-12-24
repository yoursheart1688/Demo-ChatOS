// Lỗi nghiệp vụ dùng chung: route trả statusCode + message cho người gọi.
export class FnbError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
  }
}
