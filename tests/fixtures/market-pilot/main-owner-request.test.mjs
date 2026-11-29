import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareMainCatalog } from './main-package.mjs';
import { createMarketOwnerRequest } from './main-owner-request.mjs';

const origin = 'http://127.0.0.1:8088';
const organizations = '/api/v1/organizations';
const org = '053a2d0d-89be-4bfa-8954-a20da0f60e03';
const foreign = '053a2d0d-89be-4bfa-8954-a20da0f60e04';
const {
  shops: [shop],
} = await prepareMainCatalog();
const idempotencyKey = 'dac691b0-6f7c-4f29-8712-f6c796c4994e';
const create = {
  method: 'POST',
  path: organizations,
  idempotencyKey,
  body: {
    ...shop.organization,
    address: shop.zone,
    branch: { code: 'MAIN', name: shop.zone, status: 'ACTIVE' },
  },
};

function pageFor({
  url = origin,
  mfa = true,
  status = 201,
  verifiedOwner = true,
} = {}) {
  const operations = [];
  return {
    url: () => url,
    operations,
    evaluate: async (_, operation) => {
      operations.push(operation);
      if (!operation.method)
        return mfa ? { ok: true } : { ok: false, status: 403 };
      if (operation.path === organizations) {
        return status === 201
          ? {
              ok: true,
              data: {
                organization: { ...shop.organization, id: org },
                membership: {
                  role: verifiedOwner ? 'OWNER' : 'STAFF',
                  status: 'ACTIVE',
                },
              },
            }
          : { ok: false, status };
      }
      return { ok: true, data: [] };
    },
  };
}

test('checks the main origin and MFA before allowing owner requests', async () => {
  const other = pageFor({ url: 'http://127.0.0.1:15644/shop' });
  await assert.rejects(createMarketOwnerRequest(other), /8088/);
  assert.equal(other.operations.length, 0);
  const unverified = pageFor({ mfa: false });
  await assert.rejects(createMarketOwnerRequest(unverified), /MFA/);
  assert.equal(unverified.operations.length, 1);
});

test('allows only approved organization creation and returned owner tenant routes', async () => {
  const page = pageFor();
  const request = await createMarketOwnerRequest(page);
  await assert.rejects(
    request({ path: `${organizations}/${org}/categories` }),
    /scope/,
  );
  await assert.rejects(
    request({ ...create, body: { ...create.body, name: 'Unapproved' } }),
    /scope/,
  );
  await request(create);
  const items = `${organizations}/${org}/categories?page_size=50&status=`;
  assert.deepEqual(await request({ path: items }), []);
  await assert.rejects(
    request({ path: `${organizations}/${foreign}/categories` }),
    /scope/,
  );
  await assert.rejects(request({ path: `//example.com${items}` }), /scope/);
  await assert.rejects(
    request({ path: `${organizations}/${org}/staff` }),
    /scope/,
  );
  await assert.rejects(request({ path: items, method: 'DELETE' }), /scope/);
  await assert.rejects(
    request({
      method: 'PUT',
      path: `${organizations}/${org}/storefront`,
      body: {
        slug: shop.settings.slug,
        accepting_orders: true,
      },
    }),
    /scope/,
  );
  assert.equal(page.operations.length, 3);
});

test('accepts the configured localhost gateway alias only when explicitly selected', async () => {
  const loopback = 'http://localhost:8088';
  await assert.rejects(
    createMarketOwnerRequest(pageFor({ url: loopback })),
    /8088/,
  );
  await createMarketOwnerRequest(pageFor({ url: loopback }), {
    origin: loopback,
  });
  const other = 'http://localhost:9999';
  await assert.rejects(
    createMarketOwnerRequest(pageFor({ url: other }), { origin: other }),
    /8088/,
  );
});

test('draft-only owner requests never forward a storefront publication', async () => {
  const page = pageFor();
  const request = await createMarketOwnerRequest(page, { draftOnly: true });
  await request(create);
  const path = `${organizations}/${org}/storefront`;
  const body = { slug: shop.settings.slug, accepting_orders: false };
  const count = page.operations.length;
  for (const published of [true, undefined]) {
    await assert.rejects(
      request({ method: 'PUT', path, body: { ...body, published } }),
      /scope/,
    );
  }
  assert.equal(page.operations.length, count);
  await request({ method: 'PUT', path, body: { ...body, published: false } });
  assert.equal(page.operations.length, count + 1);
});

test('binds an isolated owner request to its principal, MFA, and session before each write', async () => {
  const user = '053a2d0d-89be-4bfa-8954-a20da0f60e05';
  let identity = user,
    csrf = 'initial-session',
    verified = true,
    writes = 0;
  const page = {
    url: () => origin,
    evaluate: async (callback, args) => {
      const original = globalThis.fetch;
      globalThis.location = { origin };
      globalThis.fetch = async (path, options) => {
        if (path === '/api/v1/auth/mfa')
          return Response.json({
            data: { enabled: true, session_verified: verified },
          });
        if (path === '/api/v1/auth/me')
          return Response.json({
            data: { user: { id: identity }, csrf_token: csrf },
          });
        assert.equal(options.method, 'POST');
        writes++;
        return Response.json({
          data: {
            organization: { ...shop.organization, id: org },
            membership: { user_id: identity, role: 'OWNER', status: 'ACTIVE' },
          },
        });
      };
      try {
        return await callback(args);
      } finally {
        globalThis.fetch = original;
        delete globalThis.location;
      }
    },
  };
  const request = await createMarketOwnerRequest(page, { ownerID: user });
  for (const state of [
    { identity: foreign, csrf: 'initial-session', verified: true },
    { identity: user, csrf: 'other-session', verified: true },
    { identity: user, csrf: 'initial-session', verified: false },
  ]) {
    ({ identity, csrf, verified } = state);
    await assert.rejects(request(create), /owner session|MFA/);
  }
  assert.equal(writes, 0);
  ({ identity, csrf, verified } = {
    identity: user,
    csrf: 'initial-session',
    verified: true,
  });
  await request(create);
  assert.equal(writes, 1);
});

test('enrolls only approved active market organizations returned by GET /api/v1/organizations', async () => {
  const page = {
    url: () => origin,
    evaluate: async (_, operation) => {
      if (!operation.method) return { ok: true };
      if (operation.path === organizations && operation.method === 'GET') {
        return {
          ok: true,
          data: [
            { ...shop.organization, id: org, status: 'ACTIVE' },
            {
              code: 'OTHER-SHOP',
              name: 'Other',
              business_type: 'RESTAURANT',
              id: foreign,
              status: 'ACTIVE',
            },
          ],
        };
      }
      return { ok: true, data: { slug: shop.settings.slug } };
    },
  };
  const request = await createMarketOwnerRequest(page);
  const rows = await request({ path: organizations });
  assert.equal(rows.length, 2);
  assert.deepEqual(
    await request({ path: `${organizations}/${org}/storefront` }),
    { slug: shop.settings.slug },
  );
  await assert.rejects(
    request({ path: `${organizations}/${foreign}/storefront` }),
    /scope/,
  );
});

test('does not trust tenant IDs from denied or non-owner responses', async () => {
  for (const page of [
    pageFor({ status: 403 }),
    pageFor({ verifiedOwner: false }),
  ]) {
    const request = await createMarketOwnerRequest(page);
    await assert.rejects(request(create), /403|owner/);
    await assert.rejects(
      request({ path: `${organizations}/${org}/storefront` }),
      /scope/,
    );
  }
});
