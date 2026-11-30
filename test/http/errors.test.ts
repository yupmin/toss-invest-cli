import { describe, expect, it } from 'vitest';
import { formatError, parseErrorResponse, TossApiError } from '../../src/http/errors.js';

describe('parseErrorResponse', () => {
  it('reads the API error envelope', () => {
    const error = parseErrorResponse(
      401,
      JSON.stringify({ error: { requestId: 'req-1', code: 'expired-token', message: 'expired' } }),
      'header-id',
    );

    expect(error).toBeInstanceOf(TossApiError);
    expect(error).toMatchObject({
      status: 401,
      code: 'expired-token',
      message: 'expired',
      requestId: 'req-1',
    });
  });

  it('falls back to the X-Request-Id header when the envelope has no requestId', () => {
    const error = parseErrorResponse(
      404,
      JSON.stringify({ error: { code: 'stock-not-found', message: 'nope' } }),
      'header-id',
    );

    expect(error.requestId).toBe('header-id');
  });

  it('reads the OAuth2 error shape', () => {
    const error = parseErrorResponse(
      401,
      JSON.stringify({ error: 'invalid_client', error_description: 'Client authentication failed.' }),
    );

    expect(error).toMatchObject({
      status: 401,
      code: 'invalid_client',
      message: 'Client authentication failed.',
    });
    expect(error.requestId).toBeUndefined();
  });

  it('uses http-<status> and the body text when the body is not a known shape', () => {
    expect(parseErrorResponse(502, '<html>Bad Gateway</html>')).toMatchObject({
      code: 'http-502',
      message: '<html>Bad Gateway</html>',
    });
    expect(parseErrorResponse(500, '')).toMatchObject({ code: 'http-500', message: 'HTTP 500' });
  });
});

describe('formatError', () => {
  it('prints code, status and requestId for API errors', () => {
    const error = new TossApiError('expired', { code: 'expired-token', status: 401, requestId: 'r1' });

    expect(formatError(error)).toBe('Error: expired (code: expired-token, status: 401, requestId: r1)');
  });

  it('omits missing details', () => {
    expect(formatError(new TossApiError('offline', { code: 'network-error' }))).toBe(
      'Error: offline (code: network-error)',
    );
  });

  it('prints only the message for other errors', () => {
    expect(formatError(new Error('boom'))).toBe('Error: boom');
  });

  it('prints the code, then the name, when the message is empty', () => {
    const refused = Object.assign(new AggregateError([], ''), { code: 'ECONNREFUSED' });

    expect(formatError(refused)).toBe('Error: ECONNREFUSED');
    expect(formatError(new AggregateError([], ''))).toBe('Error: AggregateError');
  });
});
