export class PrivateInquiryError extends Error {
  constructor(
    readonly code:
      | 'confidential'
      | 'coordination_inactive'
      | 'recipient_invalid'
      | 'forbidden'
      | 'not_found'
      | 'bad_state',
    message: string
  ) {
    super(message)
  }
}
