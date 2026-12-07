"""Populate the existing local SmartQueue development API with synthetic availability.
No direct database access, credential files, dependency installation or deletions.
Run once at a time; same-day reruns reuse existing demo records and intervals.
"""
import argparse
import json
import sys
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

BASE = 'http://127.0.0.1:8000/api/v1'
IST = timezone(timedelta(hours=5, minutes=30))
DEMO = [
    ('SmartQueue Preview Hospital (Demo)', 'sq-preview-hospital', 'healthcare', 'General consultation', 30,
     [('Demo Doctor A', 'General medicine'), ('Demo Doctor B', 'General medicine')]),
    ('Urban Style Demo Salon', 'sq-preview-salon', 'salon', 'Haircut and styling', 40,
     [('Demo Stylist A', 'Hair styling'), ('Demo Stylist B', 'Hair styling')]),
    ('Prime Demo Diagnostics', 'sq-preview-diagnostics', 'diagnostics', 'Sample collection', 20,
     [('Demo Technician A', 'Sample collection'), ('Demo Technician B', 'Sample collection')]),
    ('Serenity Demo Spa', 'sq-preview-spa', 'spa', 'Wellness session', 45,
     [('Demo Therapist A', 'Wellness'), ('Demo Therapist B', 'Wellness')]),
]


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


OPENER = build_opener(ProxyHandler({}), NoRedirect())


class ApiError(RuntimeError):
    pass


def api(path, body=None, token=None, tenant=None):
    headers = {'Accept': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    if tenant:
        headers['X-Tenant-ID'] = tenant
    if body is not None:
        headers['Content-Type'] = 'application/json'
    req = Request(BASE + path, headers=headers,
                  data=None if body is None else json.dumps(body).encode('utf-8'),
                  method='GET' if body is None else 'POST')
    try:
        with OPENER.open(req, timeout=20) as response:
            return json.load(response)
    except HTTPError as exc:
        try:
            code = json.load(exc).get('code', 'HTTP_ERROR')
        except (ValueError, AttributeError):
            code = 'HTTP_ERROR'
        retry = exc.headers.get('Retry-After')
        hint = f' Retry after {retry} seconds.' if retry and retry.isdigit() else ''
        raise ApiError(f'{req.method} {path.split("?")[0]}: HTTP {exc.code} ({code}).{hint}') from None
    except (URLError, TimeoutError):
        raise ApiError('Cannot connect to the local SmartQueue API on port 8000.') from None


def all_items(path, token, tenant=None):
    items = []
    cursor = None
    seen = set()
    while True:
        query = {'limit': 100}
        if cursor:
            query['cursor'] = cursor
        page = api(path + '?' + urlencode(query), token=token, tenant=tenant)
        items.extend(page['items'])
        cursor = page['next_cursor']
        if not cursor:
            return items
        if cursor in seen:
            raise ApiError('Invalid repeated pagination cursor.')
        seen.add(cursor)


def unique(rows, predicate, description):
    matches = [row for row in rows if predicate(row)]
    if len(matches) > 1:
        raise ApiError(f'Ambiguous {description}; refusing to create duplicates.')
    return matches[0] if matches else None


def seed(token, tomorrow):
    tenants = all_items('/tenants', token)
    counts = dict(businesses=0, services=0, professionals=0, slots=0, reused_slots=0)
    expected_public = set()
    for business, slug, category, service_name, duration, people in DEMO:
        tenant = unique(tenants, lambda x: x['slug'] == slug, 'demo business')
        if tenant is None:
            tenant = api('/tenants', {'name': business, 'slug': slug, 'category': category,
                                      'timezone': 'Asia/Kolkata'}, token=token)
            counts['businesses'] += 1
        if (tenant['role'] != 'owner' or tenant['status'] != 'active' or tenant['name'] != business
                or tenant['category'] != category or tenant['timezone'] != 'Asia/Kolkata'):
            raise ApiError(f'Demo tenant {slug} does not match the expected active owner workspace; stopping.')
        tid = tenant['id']
        service = unique(all_items('/services', token, tid), lambda x: x['name'] == service_name, 'demo service')
        if service is None:
            service = api('/services', {'name': service_name, 'duration_min': duration, 'capacity': 1}, token, tid)
            counts['services'] += 1
        if not service['active'] or service['duration_min'] != duration or service['capacity'] != 1:
            raise ApiError(f'Demo service in {business} has been modified; stopping.')
        professionals = api('/schedule/professionals', token=token, tenant=tid)
        slots = api('/schedule/slots', token=token, tenant=tid)
        if len(professionals) >= 100 or len(slots) >= 100:
            raise ApiError(f'Demo workspace {business} reached the API listing limit; stopping to avoid duplicates.')
        for name, specialty in people:
            professional = unique(professionals, lambda x: x['name'] == name, 'demo professional')
            if professional is None:
                professional = api('/schedule/professionals', {'name': name, 'specialty': specialty}, token, tid)
                counts['professionals'] += 1
            if professional['specialty'] != specialty:
                raise ApiError(f'Demo professional {name} has been modified; stopping.')
            for hour, minute, allocation in [(9, 30, 'appointment'), (10, 30, 'appointment'), (11, 30, 'walk_in')]:
                start = tomorrow.replace(hour=hour, minute=minute, second=0, microsecond=0)
                published = allocation == 'appointment'
                prior = unique(slots, lambda x: x['professional'] == name and
                               datetime.fromisoformat(x['starts_at']) == start, 'demo time slot')
                if prior is not None:
                    if (prior['service'] != service_name or prior['allocation'] != allocation or
                            prior['published'] != published or prior['duration_min'] != duration or prior['buffer_min'] != 10):
                        raise ApiError(f'Existing demo interval for {name} differs; stopping instead of overwriting.')
                    counts['reused_slots'] += 1
                    slot = prior
                else:
                    slot = api('/schedule/slots', {'professional_id': professional['id'], 'service_id': service['id'],
                               'starts_at': start.isoformat(), 'buffer_min': 10, 'allocation': allocation,
                               'published': published}, token, tid)
                    counts['slots'] += 1
                if published and slot['available']:
                    expected_public.add(slot['id'])
        print(f'OK: {business}')
    catalog = api('/schedule/catalog?limit=100')
    visible = expected_public.intersection(row['id'] for row in catalog)
    print('\nCreated:', ', '.join(f'{n} {k}' for k, n in counts.items()))
    print(f'Available demo appointments returned by public catalogue: {len(visible)} of {len(expected_public)}')
    if visible != expected_public:
        raise ApiError('Some expected demo appointments were not returned by the public catalogue (possibly listing limit or concurrent booking).')
    print('Existing records were not deleted or updated. No bookings were made.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--confirm-local-demo', action='store_true', help='Confirm writes to the running LOCAL development API.')
    args = parser.parse_args()
    if not args.confirm_local_demo:
        parser.error('Use --confirm-local-demo only with the local development server.')
    print('Creating fictional sample businesses for preview@example.com using the local mock OTP.')
    challenge = api('/auth/login', {'channel': 'email', 'identifier': 'preview@example.com'})
    token = api('/auth/verify-otp', {'challenge_id': challenge['challenge_id'], 'code': '246810'})['access_token']
    tomorrow = datetime.now(IST) + timedelta(days=1)
    print(f'Demo schedule date: {tomorrow.date()} (Asia/Kolkata)')
    seed(token, tomorrow)


if __name__ == '__main__':
    try:
        main()
    except (ApiError, KeyError, ValueError, TypeError) as exc:
        print(f'Stopped: {exc if isinstance(exc, ApiError) else "Unexpected API response."}', file=sys.stderr)
        print('Earlier successful creates may remain. Correct the issue before rerunning; do not reset the database.', file=sys.stderr)
        sys.exit(1)
