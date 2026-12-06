import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectReviewedRoute } from '../harness/route-review.js';

const first = {key: 'BTC/Aster/Lighter/1', sign: 1};
const second = {key: 'ETH/Aster/Lighter/1', sign: 1};
const choices = [first, second];

test('model can select a different eligible market from the top-ranked route', () => {
  assert.equal(selectReviewedRoute({routeKey:second.key,posture:'long'}, choices, choices), second);
});

test('model cannot invent a route, reverse its direction, or override hold', () => {
  for (const result of [
    {routeKey:'unknown',posture:'long'},
    {routeKey:first.key,posture:'short'},
    {routeKey:first.key,posture:'hold'},
  ]) {
    assert.equal(selectReviewedRoute(result, choices, [...choices,{key:'unknown',sign:1}]), null);
  }
});

test('a delayed model reply cannot approve a route that lost eligibility', () => {
  assert.equal(selectReviewedRoute({routeKey:first.key,posture:'long'}, choices, [second]), null);
});
