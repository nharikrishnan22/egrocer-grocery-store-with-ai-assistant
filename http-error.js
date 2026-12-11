export class HttpError extends Error {
  // details are extra properties for the JSON error body, such as the form field that needs fixing.
  constructor(status, message, headers, details) {
    super(message);
    this.status = status;
    this.headers = headers;
    this.details = details;
  }
}
