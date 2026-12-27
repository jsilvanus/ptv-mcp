# PTV v12: changes since the vendored spec (review 2026-12-27)

Source: the Finnish v12 changelog on kehittajille.suomi.fi (the "muutosloki" page, stored copy from 2026-10-29). The live OpenAPI document on docs.palvelutietovaranto.suomi.fi could not be fetched from the build environment (host not allowed), so the vendored `docs/ptv-api-documentation.json` (v12 beta 0.1.0, checked 2026-09-23/24) has NOT been compared with the current spec yet. Treat this list as the known gap, not as a complete diff.

## Status (per the same page)
- Search API (OUT): beta in production since 03–04/2026. Breaking changes possible until end of October 2026, none planned from November 2026 (new fields may be added).
- Import API (IN): test environment only; may still have breaking changes. Production planned for April 2027.
- v11 OUT and IN stay available until April 2027. All integrations must move to v12 by then.
- Production needs an API key.

## Breaking changes after the vendored spec's date (must be reflected in the adapter)
- Paths: `/channel` becomes `/service-channel`. The `content-id` path segment is removed (e.g. `/service/content-id/{id}` becomes `/service/{id}`). The single-form `content-id` segment is removed. `/contentId/items` on service collections is removed.
- Enums: `channelType` renamed to `serviceChannelType`, with values `ElectronicChannel`→`EService`, `PhoneChannel`→`TelephoneService`, `PrintableFormChannel`→`PrintableForm`, `ServiceLocationChannel`→`ServiceLocation`, `WebChannel`→`WebPage`.
- EService fields: `signature`→`electronicSignature` (`signature.quantity`→`electronicSignature.numberOfRequiredSignatures`), `authentication`→`electronicIdentification`, `link`→`webAddress`. TelephoneService and WebPage: `link`→`webAddress`.
- Connections: new required `orderNumber` (integer, nullable); new required `contactMethodPriority` on connection, organisation and service location; some parameter/field renames (e.g. `channelContentId`→`serviceChannelContentId`).
- Addresses: new required `municipalityCode` on street addresses.
- Service collection items: `ItemType` value `Channel` renamed to `ServiceChannel`.
- Forms: `supportContactMethodPriority` required on e-service channel, printable form, web page.
- General descriptions: `summary` removed (2 Jun 2026); `additionalInformation` removed (22 Apr 2026); `generalDescriptionType` (single) becomes `generalDescriptionTypes` (list); `keywords`→`freelyAssginedKeywords` (spelling as on the page; check the spec).
- Code lists: names only for languages that have translations (no null entries for se/smn/sms).
- Areas: `provinces`→`regions` (path `/province-codes`→`/region-codes`, parameters `provinces`/`provincesMatch`→`regions`/`regionsMatch`, response `area.provinces`→`area.regions`). Wellbeing counties renamed to "wellbeing services counties" (path, parameters and `area.wellbeingServiceCounties`→`area.wellbeingServicesCounties`).
- Externals: `externalId` search removed (30 Jun 2026). Replacement search endpoints are `/service/external-ids`, `/organization/external-ids`, `/service-channel/external-ids` (test env only, per the page).
- Errors: `path` in error responses changes from JSONPath to JSON Pointer (25 Aug 2026).
- Schema names: the `Schema` suffix is removed from type names (affects generated code).
- Paging: possible duplicates or skipped items when content is archived or restored mid-search (announced 17 Mar 2026).

## Non-breaking, useful for reading
- Language-version filter on organisation, service and channel search (any/all).
- `publishedAtOrAfter` filter on service collection, general description and connection search; `publishedAt` on connections.
- Service collection search by collection id; archived connections and archived service collections endpoints.
- `GET /api/v12/postal-codes` (cache locally); `GET /api/v12/country-codes` returns `isValid`.
- Web page `name` field; `accessibilityRegisterServicePointId` on service locations.
- Multiple API keys per organisation (up to 10).
- Usage types on general descriptions: `Church`, `EmploymentArea`, `Municipality`, `Other`, `WellbeingServicesCounty`.

## Outcome of the 2026-12-27 check
- The vendored spec `docs/ptv-api-documentation.json` is now the document fetched on 2026-12-27 from docs.palvelutietovaranto.suomi.fi/api-documentation/v12/openapi.json (version field still 0.1.0 in the document).
- Path set: the only path that changed is the connection path parameter (`channelContentId` to `serviceChannelContentId`). The adapter already reads `serviceChannelContentId` with a fallback to `channelContentId`.
- The adapter already uses the new path names (`/service-channel`, `/region-codes`, `/wellbeing-services-county-codes`) and channel types (`EService`, `TelephoneService`, etc.). `normalizeChannelType` accepts them.
- The spec has 380 component schemas (320 before). Most are new service-hour and channel schemas. Only the response schemas the adapter reads were checked.
- Wire types are generated from the spec into `src/ptv/v12/wire-types.ts` (openapi-typescript, as for v11). The hand-written `wireModel.ts` is kept for now.
- `src/ptv/v12/specPaths.test.ts` fails if the adapter calls a path the vendored spec does not document.

## Still to do
1. Move the adapter's hand-written wire model onto the generated types, field by field.
2. Live verification against the test environment with a real key (the pilot tenant is still unconfirmed).
3. Write-side v12 (phases 10 and 11) waits for DVV's write beta. The import API is still test-only.

## Field-by-field check of the read models (2026-12-27)
Compared the hand-written wire model (`src/ptv/v12/wireModel.ts`) and the mappers with the generated schemas of the current document.

Fixed in this change:
- Connection search filter: the adapter sent `channelContentIds`. The spec's `ConnectionSearchRequest` has `serviceChannelContentIds`, so the channel filter was ignored. Now `serviceChannelContentIds`.
- Connection response: the spec's `ConnectionResponse` has `serviceChannelContentId`. The mapper read only `channelContentId` and would have thrown "no service/channel id" on real responses. `serviceChannelContentId` is now read first.

Checked and consistent with the spec:
- Service: `serviceType`, `languageVersions` (name, summary, description), `serviceLanguages`, `generalDescriptionContentId`, `organizationContentId`, code lists as string arrays (`serviceClasses`, `ontologyTerms`, `targetGroups`, `lifeEvents`, `industrialClasses`).
- Service channel: `serviceChannelType` (`EService`, `WebPage`, `TelephoneService`, `PrintableForm`, `ServiceLocation`), `languageVersions`, `organizationContentId`.
- Organisation: `parentOrganizationContentId`, `businessId`, `languageVersions`.
- Service collection: `items` with `itemType` (`Service`, `ServiceChannel`) and `contentId`; the mapper keeps only `Service` items.
- General description: `serviceType`, `languageVersions`, `generalDescriptionTypes` (not mapped yet).

Not in the spec, so the mapper's fallbacks are dead code: `summary`, `serviceChannelIds`/`serviceChannels` (filled from connection search), `modifiedAt`, `sourceId`, `publishingStatus`, `businessCode`, `parentOrganization`. Responses carry `publishedAt` and `migratedAt` only.

Not done: the full move onto the generated types. `wireModel.ts` is still hand-written. Typing it from `components['schemas']` breaks about 40 fixtures in the adapter tests and every mapper, so it should be its own change.
