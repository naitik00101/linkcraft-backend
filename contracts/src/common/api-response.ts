/** Envelope shapes returned by the API response interceptor and the global exception filter. */

export interface ApiResponse<T> {
  success: true
  data: T
  timestamp: string
}

export interface ApiFieldError {
  path: string
  message: string
}

export interface ApiErrorResponse {
  success: false
  statusCode: number
  message: string
  errors?: ApiFieldError[]
  path: string
  timestamp: string
}
