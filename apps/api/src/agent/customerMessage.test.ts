import { describe, expect, it } from 'vitest';
import {
  NEXT_STEP_LINE,
  SAFE_CUSTOMER_MESSAGE,
  promisesMoney,
  withoutMoneyPromises,
} from './customerMessage';

describe('promisesMoney', () => {
  it('catches sentences that promise money will move or has moved', () => {
    expect(
      promisesMoney(
        'We are initiating a review to ensure these funds are credited to you immediately.',
      ),
    ).toBe(true);
    expect(promisesMoney('Your $200.00 will be credited within 24 hours.')).toBe(true);
    expect(promisesMoney('The payment has been reversed.')).toBe(true);
    expect(promisesMoney('You will receive your refund shortly.')).toBe(true);
    expect(promisesMoney("You'll get your money back by Friday.")).toBe(true);
    expect(promisesMoney('Your transfer failed and we are returning the money to you now.')).toBe(
      true,
    );
  });

  it('leaves findings and next steps alone', () => {
    expect(
      promisesMoney('We confirmed your 200 USDT deposit reached your Cleva address on TRON.'),
    ).toBe(false);
    expect(promisesMoney('It has not yet appeared in your wallet balance.')).toBe(false);
    expect(promisesMoney('Cleva has no record of it, so the deposit was not credited.')).toBe(
      false,
    );
    expect(promisesMoney('It has not been credited yet but it will be credited today.')).toBe(true);
    expect(promisesMoney('Our team will confirm the next step and update you.')).toBe(false);
    expect(promisesMoney('You will receive a confirmation once this is resolved.')).toBe(false);
  });
});

describe('withoutMoneyPromises', () => {
  it('drops the promise, keeps the findings and adds the next step', () => {
    const result = withoutMoneyPromises(
      'We have confirmed your $200.00 USDT deposit on the TRON network but it has not yet appeared in your wallet balance. We are initiating a review to ensure these funds are credited to you immediately.',
    );
    expect(result.removed).toHaveLength(1);
    expect(result.message).toBe(
      `We have confirmed your $200.00 USDT deposit on the TRON network but it has not yet appeared in your wallet balance. ${NEXT_STEP_LINE}`,
    );
  });

  it('does not repeat the next step when the message already has one', () => {
    const result = withoutMoneyPromises(
      'We found your deposit. It will be credited today. Our team will update you soon.',
    );
    expect(result.message).toBe('We found your deposit. Our team will update you soon.');
  });

  it('falls back to a safe message when nothing is left', () => {
    expect(withoutMoneyPromises('Your refund will arrive tomorrow.').message).toBe(
      SAFE_CUSTOMER_MESSAGE,
    );
  });

  it('returns a clean message unchanged', () => {
    const clean = 'We looked into your payment and our team will confirm the next step.';
    expect(withoutMoneyPromises(clean)).toEqual({ message: clean, removed: [] });
  });
});
