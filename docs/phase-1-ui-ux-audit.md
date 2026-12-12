# Phase 1 UI and UX audit after cloud restore

This ledger records verification on the restored branch. The original cloud-only commits were not recovered. Previously synced work through `21be6e3` is intact; cloud-only behaviors must be checked against that baseline and reconstructed where missing. Historical test receipts are not release evidence for the restored branch.

| Surface | Verified on restored branch | Still to verify |
| --- | --- | --- |
| Business Workspace → Locations | At 320 px, a simulated failed equipment read stays beside the selected branch. Retry issues one branch-scoped read, keeps the branch selection, and restores keyboard focus without refetching the branch list or writing. The adjacent travel settings fixture and a real browser/API/disposable PostgreSQL branch-hours and equipment-archive scenario passed. | Device and assistive-technology checks, long paginated inventory and travel ergonomics. |
| Customer Account → Saved businesses | At 320 px, invalid list data and an unconfirmed removal lead to a read-only refresh, not an apparent empty list or a repeated write. Keyboard focus stays on refresh, and a late response from an unmounted panel is discarded. Adjacent public profile and saved-business fixtures passed. | Other account workflows, discovery and booking response recovery, and physical/assistive acceptance. |
| Staff Overview | At 390 px, loading and unavailable totals do not appear as zeros. The Refresh action remains focused and quick links stay usable; only a successful empty response shows zero. Real browser/API/PostgreSQL confirmed the staff shift still supports missed-call rejoin. | Other staff tabs, physical devices and assistive testing. |
| Reservations | At 390 px, a failed or pending board keeps an existing confirmation read-only and leaves exact booking reference lookup available. Once the refreshed version matches, actions can be reviewed again. Keyboard focus returns safely; the outage fixture sends no writes. | Further real appointment state variants, devices and assistive testing. |
| Calendar, Reception and queue | Not retested across all states. | Reconstruct remaining prior cloud-only handling and closed history. |
| Walk-in ticket status and kiosk | Hindi retry at 320 px and Telugu reconnect at 390 px recovered without stale content or extra reads and preserved keyboard context. Live disposable PostgreSQL browser tests confirmed a rendered QR opened a private status, cancellation was reflected, and kiosk retry did not duplicate a ticket. | Physical scanner and kiosk devices, translations and assistive checks. |
| Waiting room and kiosk management | UTC expiration is consistent on creation and read across UTC and Asia/Kolkata database sessions; lifetime, expiry and scope are unchanged. Real Chromium/API/PostgreSQL exercised the kiosk and anonymous display. | Physical screens and signage. |
| Mobile Explore | At 320 px, invalid catalog data shows failure rather than an empty list. The customer can retry the same shop, date and filters, seeing no unverified times. Seven Expo-web cases passed, including two using real disposable PostgreSQL. | Physical native devices and all assistive gestures. |
| Customer booking → Waitlist and offers | Malformed offers, options or entries stay unavailable instead of crashing booking. At 320 px with reduced motion, retry recovered a valid list, stale confirmation disappeared and recovery issued no writes. Actual Chromium/API/PostgreSQL verified private waitlist joining and authorized staff offer withdrawal with bookings unchanged. | Native checks, production readiness, and broader booking/discovery failure states. |
| Customer booking → Discovery and date picker | Invalid availability is distinguished from a verified empty result. The 320 px sheet preserves the business, date and focused recovery control, and only renders appointment choices after a valid refresh. Contextual business, professional and branch links preserve safe fallback. Real API/PostgreSQL verified service discovery and finish-by/reschedule consent. | Mobile discovery recovery and device/assistive acceptance remain separate. |
| Public business, branch and professional profiles | At 320 px, a bad profile payload shows an in-place retry before public facts or child requests appear. Genuine 404s remain unavailable. Real API/PostgreSQL confirmed contextual lookup and explicit customer consent. | Branch and appointment lists also validate and retry independently. Deployed profile media and device acceptance remain open. |
| Customer Explore → business cards | Chromium checked 220 ms photo-only depth on desktop hover, return to rest, stable title/price/action geometry, no reduced-motion or 320 px touch tilt, no search-page overflow, and unchanged mouse/touch/keyboard booking entry. Adjacent service discovery passed with the real API and disposable PostgreSQL. | Physical-device and assistive-technology acceptance. |
| Staff account → active sessions | Browser-cookie and bearer active-session lists match the stored expiry instant and serialize it in UTC for UTC and Asia/Kolkata database connections. Role, lifetime and cookie policy are unchanged. | Native device acceptance, real identity/recovery and production security acceptance. |
| Customer Explore → sorting | At 320 px, keyboard sorting changes the order of already loaded results, keeps focus and the selected order across poll refresh, and opens the same business/date/service. Missing prices appear last and ₹0 is treated as a listed price. Real discovery and adjacent hover and recovery checks passed. | Physical and assistive testing; rating sort needs vetted catalog data. |
| Staff queue → cancelled walk-in history | Disposable PostgreSQL verified the read-only, same-day, staff-only endpoint, no-store, redacted projection and cap. Real browser missed-call rejoin still works. | A staff UI, completed-visit history and device acceptance. |
| Mobile Explore → sort controls | Expo Chromium at 320 px checked default chronological and valid listed price ordering, checked state, keyboard focus and no overflow. The selected date, filters and sort survive automatic refresh, and the same booking context opens. Adjacent finish-by passed on real disposable PostgreSQL. | Physical Android/iOS gestures and assistive technology acceptance. |
| Staff Queue → Recently closed tickets | Production Chromium at 320/390 px with reduced motion confirmed loading, cap, invalid data, denied/empty states, keyboard refresh and stale-state clearing. A real cancelled token appeared only in the selected queue's history; a separate called token and appointment were unchanged. | Physical staff-device checks and completed-visit history. |
| Customer My bookings → Group bookings | A single compact disclosure separates loading, verified empty and failure. At 320 px, focused retry is one read; normal polls do not close a review, while changed/unreadable results pause actions until reverified. Actual private group checkout, rescheduling and cancellation passed. | Physical and assistive checks and wider appointment history cases. |
| Staff Reception → Appointment QR | 320/390 px reduced-motion fixtures checked click/keyboard focus, denied camera, malformed/unavailable preview and explicit arrival. A real Chromium simulated camera stream decoded the customer QR and started service once via disposable PostgreSQL; replay denied. No new step or tab. | Physical camera and production acceptance. |
| Customer My bookings → Individual appointments | At 320/390 px, concise outage feedback keeps one focused Refresh action, preserves view-only last-known cards, prevents stale response replay, and distinguishes verified empty. Real Chromium/PostgreSQL group, finish-by and waitlist workflows passed adjacent checks. | Physical phone, assistive technologies and broader device validation. |
| Mobile My Token → history | 320/390 px Expo Chromium verified focused private-only retry, old-account abort, true empty and read-only failure. Actual PostgreSQL group/cancel and adjacent QR/Explore checks passed. | Native hardware and assistive testing. |
| Business Workspace Calendar → retry | 320/390 px reduced-motion browser fixtures kept day, view and capacity; unavailable data did not show a previous branch or offer reserve actions. Real Chromium/PostgreSQL proposal required customer acceptance. | Physical staff tablets and assistive testing. |
| Account → Dependent profiles | 320 px Chromium validated focus after retry, error vs verified empty, reopen revalidation, stale action clearing and session expiry. Real Chromium/PostgreSQL verified private dependent booking and that archiving does not change the appointment. | Physical-device and assistive checks. |
| Public branch → Book | 320/390 px production Chromium validated branch/date handoff from a partial public preview and safe fallback for missing or expired data. No slot selection or write was triggered. Adjacent API/PostgreSQL profile and customer-consent cases passed. | Real mobile device and assistive checks. |
| Local business reviewer → evidence | 320 px keyboard retry preserved the chosen reason, withheld approval while evidence was unavailable, and required an explicit synthetic decision after recovery. Actual disposable PostgreSQL confirmed the outcome and production still returned 404. | Production identity/evidence policy and staff-device acceptance. |
| Mobile Updates → appointment changes | 320/390 px Expo Chromium verified one in-place retry with keyboard focus, verified empty vs unavailable, stale action clearing and preserved retry delay across tab return. Real proposal and waitlist tests used disposable PostgreSQL. | Native devices, OS permission/UI and production notification acceptance. |
| Mobile Profile → Dependent profiles | 320/390 px Expo Chromium distinguished malformed responses from verified empty, held keyboard focus during one read-only retry, and suppressed late results from a prior account. Unconfirmed writes were not replayed. Disposable API/PostgreSQL verified retry, consent-based add and archive; adjacent appointment changes still required acceptance. | Physical Android/iOS, assistive technology and release acceptance. |
| Staff Queue → Walk-in kiosk controls | 320/390 px reduced-motion production-build Chromium confirmed an unconfirmed link change clears the displayed link, requires a fresh status read, and restores keyboard focus on link expiry. Disposable API/PostgreSQL confirmed issuance, one ticket after an uncertain response and revocation. | Physical kiosk, staff-device accessibility and release acceptance. |
| Mobile bottom navigation | Expo Chromium at 320/390 px checked all five labels on one line, 44 px or larger targets, no horizontal overflow, one selected tab and visible keyboard focus. Pixel checks in both themes found matching screen backgrounds behind the rounded corners and a consistent bar through the bottom edge. | Physical Android/iOS safe areas and OS accessibility settings. |
| Mobile Explore → Appointment waitlist history | Expo Chromium at 320/390 px distinguishes malformed history from verified empty, keeps one focused read-only retry, and preserves a valid service/date selection. Unconfirmed cancellation keeps existing records read-only until verified, with no automatic mutation replay. The actual API/disposable PostgreSQL flow verified separate joining and cancellation, history pagination, and booking only after explicit offer acceptance. | Physical devices, screen readers and release acceptance. |
| Staff Queue → Waiting-room display controls | Production webpack Chromium at 320/390 px verified keyless status checks, hiding Open and Copy after expiry/uncertainty, focus recovery and wrapping valid long Unicode station labels. Actual API/PostgreSQL confirmed a live token-only display, counter interactions and revocation. | Physical waiting-room screens and assistive technology. |
| Mobile Explore → Saved businesses | At 320/390 px Expo Chromium, an invalid list does not crash or interrupt public Explore. One focused reload verifies the private list or verified empty. Account switching discards late reads, and an unconfirmed removal is never sent twice. Actual API/disposable PostgreSQL verified recovery after invalid data and a lost removal response, with no appointments created. | Native device and assistive technology checks. |
| Configuration → Staff listed prices | At 320/390 px production Chromium, uncertain or malformed replies never determine the displayed price. One scoped status check verifies the current amount, discards the old draft even when the version is unchanged, and requires a new edit before saving. Actual API/PostgreSQL confirmed a successful write whose response was lost can be recovered without a second write. | Physical staff-device and assistive technology checks. |
| Customer My bookings → completed-visit rating | At 320/390 px, one focus-safe read-only check distinguishes invalid data from no prior rating and restores the actual stars after an uncertain write. A mismatched receipt is not a success or retried automatically. Actual Chromium/API/PostgreSQL verified a completed visit and one persisted rating despite losing its response. | Physical device and assistive technology checks. |
| Operations → Rolling schedules | At 320/390 px, only verified rules permit actions. Serialized refreshes preserve the unsaved draft through a temporary read failure; a lost response requires manual verification and a new deliberate action. Actual API/PostgreSQL confirmed a stop leaves generated intervals and a confirmed booking untouched. | Physical staff devices; production generation lifecycle and release acceptance. |
| Mobile My Token → completed-visit rating | Expo Chromium at 320/390 px tested keyboard and emulated touch. Opening appointment history alone reads no ratings; an explicit disclosure reads just that completed visit. A lost save response requires a read-only check and no repeat. Actual API/PostgreSQL served a real completed synthetic visit and one persisted rating. | Physical Android/iOS and screen-reader acceptance. |
| Staff Queue → Recently closed tickets: completed walk-ins | Production Chromium at 320/390 px verified completed/cancelled classifications, local close times, cap, and clearing denied or unreadable data. Actual API/PostgreSQL completed and cancelled anonymous tokens, then read both without affecting a waiting token or exposing names. | Physical staff devices, cross-day history and broader reporting. |
| Mobile Profile → Account security | At 320/390 px, a verified non-current session is the only target, Keep gets keyboard focus first, backgrounding discards the review, and an unknown result requires a read-only session check. Actual Expo Chromium/API/PostgreSQL opened two mock-OTP sessions with the normal cooldown, verified one real revocation despite losing its response, and kept the current sign-in. | Physical phones, OS secure storage and assistive technology. |
| Business Workspace → Business verification request | Production Chromium at 320/390 px distinguishes unavailable, unsubmitted and submitted. After an unconfirmed write, one scoped status check is required; a still-unsubmitted request needs fresh attestation. Actual API/PostgreSQL verified one persisted request with a lost response and no change to active status. | Real business evidence, reviewer policy, verified badge and production acceptance. |
| Mobile Explore → Branch details | At 320/390 px, a scoped, read-only branch hint appears separately from business-provided hours, uses the branch timezone and expires at the start or after 60 seconds. Wrong-branch data does not replace the selected branch. Actual Expo Chromium/API/PostgreSQL verified two distinct branch-local times with no booking writes or automatic map activation. | Physical hardware and assistive technology. |
| Business workspace → Professional verification test | 320/390 px development Chromium distinguished a verified new request, changed details and unreadable status. After an uncertain write, one scoped read is needed before another deliberately attested request. Actual loopback/API/PostgreSQL recovered the stored synthetic request without replay. Production browser tests confirmed test UI unavailable and reviewer route 404. | Real professional evidence and production review policy. |

## Responsive overlap acceptance

On each updated surface, check at 320/390 CSS px, tablet and desktop. Look for clipped or intersecting labels, unusable actions under pinned navigation, and unintended horizontal page scrolling. Include long synthetic labels, larger text, keyboard reachability and reduced motion. Assert visible text bounds or pointer hit tests in addition to comparing screenshots. Test deliberate scrolling separately from accidental overflow. This is an incremental matrix, not device or whole-app sign-off.

| Surface | Verified this pass | Still to verify |
| --- | --- | --- |
| Customer web → Discover and booking sheet | The sheet exit has its own persistent toolbar; on phones the review action focuses the summary without a URL jump. Fixed the Discover heading/Refresh row that widened the 320 px document to 380 px with larger text. Regression covers a long business name, pointer hit targets, focus restore, scroll width and no submission at 320, 390, 768 and 1280 px. | Other dialogs and account states, actual browser zoom and physical devices. |
| Business Workspace → expanded and folded navigation | At 150% root text size, narrower cards previously allowed labels to extend into adjacent areas. At 320, 390, 768 and 1280 px, visible labels now stay inside each card and outside the icon area; More tools and Reservations retain keyboard navigation and panel focus. | Other staff pages and assistive-technology/device checks. |
| Expo web → booking date controls and bottom tabs | Date, Previous and Next remain distinct, reachable by keyboard/pointer, and change and restore the date at 320/390/768/1280 px; stress text up to 200%. All five bottom labels and tap targets remain distinct at the normal font size on 320/390 px. | Native OS font scaling, screen reader, hardware safe-area and other modal/long-list combinations. |
| Queue Command → filters, sidebar and counter actions | 150% root text at 320/390/768/1280 px. The tablet reservation-date pair and search/status controls now reflow and the vertical sidebar cards stay in the rail. Long synthetic assigned station/service names and queue action labels fit. The skip link only occupies the viewport when focused. The pending-ticket confirmation at 320 px/150% kept Keep and Cancel separate and clickable, restored keyboard focus on Escape, and then cancelled one synthetic ticket after explicit confirmation through the actual API/DB. | Other queue states, physical devices, browser engines and assistive technology. |
| App → bottom tabs with enlarged text | Expo Chromium preserved the normal one-row bar. Five labels enlarge and reflow to two rows only when the narrow web layout needs it (320 px/200%, 390 px/175%); 768 px/200% stayed one row. The icons and glyphs fit their tab targets and the last Profile copy remained scrollable above the bar. Native code reserves more vertical room when OS fontScale increases. | Physical Android/iOS font scaling, screen readers and safe areas. |
| Kiosk and private ticket status → translated actions | At 320/390/768/1280 px with 150–200% root text, Hindi and Telugu kiosk issue/reset and ticket recovery controls stay inside their cards with hit-tested labels. The digital ticket link is sized as a real tap target. Narrow actual PostgreSQL flow retains one ticket after a lost response and no issuance after revocation. | Physical kiosk, mobile camera and native font settings; other translation and display-state combinations. |
| Reception → appointment QR review | At 320/390/768/1280 px with 150% root text, a long service name no longer shares an undersized column with the token badge. Camera denial and Escape keep manual entry available. Preview is read-only and Start and Check in only stay distinct. The actual 320 px flow used a synthetic camera stream decoded from the rendered booking QR. | Physical phone camera, permissions and assistive technology. |
| Anonymous waiting-room → active calls and empty/offline board | 320/200%, 390/150%, 768/200%, and 1920/150% Chromium kept long synthetic numeric identifiers intact, with no customer or private counter labels, no horizontal clipping, and no animation on call updates. The 320 px actual API/DB journey showed a held and moved call and cleared the public board after revocation. | Physical TV/display, phone zoom and screen-reader behavior. |
| Customer Account → dependent review | 320/200%, 390/175%, 768/200%, 1280/150% Chromium verified the long name stays within the content area and the Keep/Confirm labels do not split within words. Both targets remain distinct and reachable; keyboard lands on Keep first and returns to Archive when dismissed. The narrow real API/PostgreSQL journey added, booked for and archived a synthetic dependent without moving the booking or exposing the dependent to staff. | Physical OS text sizing, other account screens and assistive technology. |
| Public branch profile → directions and booking | Large text and long synthetic branch/address values at 320/390/768/1280 px. Narrow spacing gives the directions and booking actions room; the masthead wraps in flow so the branding and theme control do not clip or cover the page. The directions URL and privacy flags are checked without opening the external service. Deep-link booking retains the intended branch/date and does not select a slot or write. | Phone browser/OS font settings and external map behavior. |
| Operations Calendar → propose a new time | 320/390/768/1280 px at 150% text; the original appointment context wraps instead of making the proposal dialog scroll sideways. Calendar date controls and move source stay readable, and review remains distinct from sending. A targeted actual API/DB flow leaves the original booking in place until explicit customer acceptance. | Physical staff devices, assistive technology and broader dense-calendar states. |
| Mobile Updates → waitlist offer review | On the narrow Expo browser, a long service name remains in the card instead of crowding button labels. Keyboard review lands on Back without booking, and Back restores the originating Review button. Confirm remains separate with service-specific accessibility text. Actual disposable API acceptance still books only after deliberate confirmation. | Native device focus, OS text scaling and assistive technology. |
| Staff Waitlist → eligibility preview | At 320/390/768/1280, malformed eligibility or inconsistent history counts no longer leave a previously checked automatic replacement authorized. A valid scoped preview is required before issuing after a failed check. This does not change server-side eligibility, worker configuration, or authorize more than one replacement. | Real waiting-list delivery, production worker operation and physical devices. |
| Customer My Bookings → change appointment time | Narrow and enlarged-text keyboard checks keep Close separate from the scrollable form and retain focus on the retry control during and after a failed availability check. The real test API journey kept the original booking confirmed through a failed scoped read and retry, then moved it only after a deliberate confirmation. | Physical device zoom and keyboard, native date-time placeholder at extreme text sizes, and broader interrupted-write scenarios. |
| Staff private photo review → verify scan state and decision | A successful HTTP status alone is not confirmation. Checks at narrow and desktop widths reject a receipt for another photo or a decision that does not match the requested transition. The UI clears stale approval/publication controls and requires a read-only Refresh scan status action. | Production scanner, storage and identity setup; physical camera and assistive technology. |
| Signed-in booking page → masthead and backdrop | Route-local nav, hero action and long headings reflow. Absolute document width no longer expands at 320, 390, 768 or 1280 px in the enlarged-text modal matrix; the underlying controls remain present. The category rail still scrolls intentionally. | At 320 px/200% the decorative heading can exceed its own inner column without expanding the document. Review its alignment along with native date/time field placeholders, hardware and full-page zoom. |
| Customer booking → headline and optional finish-by | At 320/200%, 390/175%, 768/200% and 1280/150%, the visible headline line rectangles fit inside their own column. The rescheduling date-time field is reachable and the test fills and clears it without a write. The real test API reschedule still requires confirmation. | Inspecting the populated native control confirms internal segment clipping at 320/200%; more horizontal padding relief alone did not resolve it. A separate, accessible date/time presentation needs its own cross-browser and timezone checks. |
| Reservations → equipment disruption recovery | At 320/390/768/1280 px and 150% text, a failed inventory read discards the old selection and blocks recording while keeping the branch and times. Keyboard retry returns to the refreshed picker, and a delayed result from another branch cannot replace it. The actual local API/DB outage simulation showed no write until deliberate fresh selection; the subsequent proposal kept the booking intact. | Long names in native closed dropdowns, repeated-failure focus, physical devices and assistive technology. |
| Customer rescheduling → separate finish-by date and time | Separate labeled native inputs stack below the business timezone. At 320/200%, 390/175%, 768/200% and 1280/150%, each input is independently reachable, partial input cannot confirm, and Clear restores focus to the date. Untouched deadlines keep their exact stored instant rather than rounding through the displayed minute. | Native date/time styling in other workflows, physical browser/OS settings, other browser engines and assistive technology. |
| Reservations → repeat equipment inventory retry | At 320/390 with 150% text, the Retry button stays in place through two failed reads, blocks duplicates and only transfers focus on success if the user has not moved elsewhere. Tablet and desktop regressions cover normal recovery and stale branch isolation. | Physical devices, assistive technology and long names in closed native selectors. |
| Discovery → visit date and finish-by reset | At 320/200%, 390/175%, 768/200% and 1280/150%, clearing only the finish cutoff returns focus to its input and preserves the date; clearing the visit date returns focus to the date and disables finish-by. The hint changes with the enabled state, and reset sends only scoped reads. At 320/200% a click hit test caught the masthead covering the scrolled-to date field. The phone-only booking masthead now scrolls with the page, and the rerun hit all controls without page overflow. The actual API/PostgreSQL discovery regression also passed. | Physical phones, other browsers and all remaining discovery interactions under assistive technology. |
| Reception QR → narrow review and action row | The panel and its action columns can shrink to the available width; headings and action text reflow without moving or hiding Start and Check in only. 320/390/768/1280 at 150% Chromium passed the scroll-width, distinct controls and explicit transition checks. | Physical Android Chrome on the synthetic laptop stack (8850e2c): Reception displayed Appointment found while the API still reported Confirmed, and the API later reported Checked in. Start-to-serving, other browsers, and native-app acceptance remain unverified. |
| My Bookings → cancellation after a lost response | Confirm keeps keyboard focus while the request is pending and when the result cannot be verified. A held request plus repeated Enter produced one PATCH; another attempt needs a fresh booking snapshot. Existing keep/refresh/confirm behavior remains deliberate. | Native/device accessibility and other interrupted-write scenarios. |
| My Bookings → proposed-time review and back | Keyboard Enter opens review but keeps focus on the same disclosure button, now labeled Back without deciding. Leaving and reopening resets deadline-risk acknowledgment and never changes the booking. Long service and branch labels and controls were checked at 320/200%, 390/175%, 768/175%, and 1280/150%. Existing deliberate accept and same-key uncertain acceptance recovery still pass. | Other browser engines, physical devices and assistive technology. |
| Staff kiosk controls → check status through repeated failures | The status control remains focusable and its name stays stable while waiting. A live checking message replaces the old expiry until a confirmed read, and repeated Enter does not duplicate a waiting GET. The failure/retry and recovery were checked at 320/390/1280 with 150% text; grant changes remain deliberate. | Physical kiosk, other browser engines and assistive technology. |
| Mobile My Token → appointment change review | Expo Chromium at 320 px with 26 px rendered labels verified keyboard Review → safe Back and focus restoration; reopening resets risk, and Space and touch toggle the explicitly labeled consent once. During the real API/PostgreSQL Updates → My Token journey, backing out did not change the confirmed appointment, and it moved only after explicit acceptance. | Native-device and screen-reader focus/consent behavior. |
| Staff Counter Operator → assigned station, reserve and toolbar | At 320 px, a long station/service name and reserve option no longer widen the page or station, at normal text or 200%. Reserve selection remains intact, Call is still reachable without writing, and Sign out and theme controls are independently visible and hit-tested after wrapping. The wider queue checks cover 390/768/1280 at 150%. | Native closed-select label presentation, other browsers and physical staff devices. |
| Mobile Explore → branch and service choice on date change | At 320 px with 26 px rendered labels, a long branch choice previously extended beyond 1050 px. Location, service and time controls now wrap in the available space with 44 px hit areas. A date reload clears prior choices until current availability arrives. Keyboard selection is announced and opening/refreshing does not book anything. | Native font scaling, other browsers and hardware. |
| Staff Configuration → appointment closures read retry | At 320 px and desktop, Refresh remains a keyboard target, announces waiting, and blocks writes or duplicate refreshes while checking. Failed reads clear stale date-changing controls; a fresh read restores them without changing an appointment. | Physical devices and other engines. |
| Mobile Notifications → booking deadline status | Expo Chromium at 320/390 px showed an explicit unavailable state for unreadable history or missing estimates, not stale personalized warnings or an epoch date. At 320 px with 26 px labels, the retry target was reachable, retained focus, and issued one scoped read despite repeated Enter. Sign-out clears private details. Eight targeted browser checks passed. | Native phone font scaling, screen readers, and actual push delivery. |
| Staff Waitlist → temporary offer withdrawal | At 390 px, opening review puts keyboard focus on Keep offer active. Keeping the offer restores focus to Withdraw temporary offer and does not write. A separate explicit confirmation issues one versioned withdrawal. Nine targeted Chromium fixture checks passed. | Physical staff devices, other engines and production delivery. |
| Mobile Profile → Family booking permission | At 320 and 390 px with enlarged text, a focused permission checkbox now responds to Space and exposes the updated checked state. Touch toggles once, Add remains deliberate, and changing consent alone writes nothing. Four Expo Chromium checks passed. | Physical browser, native devices and screen readers. |
| Staff Queue → Waiting-room display grant | At 320/390 px, checking or stopping a display announces progress and keeps the initiating control keyboard-reachable during the request. Stopping restores focus to Check; an active viewer reference is not disclosed after stopping. Three Chromium checks passed. | Physical display, browser engines and assistive technology. |
| Customer Discover → scroll reveal | Business artwork and titles make a small once-only arrival as they enter the viewport. Whole cards, actions and scroll remain native and stable. Eight Chromium checks at 320/390 with enlarged text and desktop included fast scroll, keyboard focus, reduced motion and missing viewport observer. | Physical-device smoothness, business profile rollout, and other browser engines. |
| Mobile Profile → Push settings | At 320/390 px with enlarged text, signed-in Expo Web explains that push setup is in the native app and never requests permission or calls push setup. In-app updates remain available. Native settings use explicit, read-only status recovery when a response is unreadable or contradictory. Eight Expo Chromium cases and 93 unit tests passed. | Native permission and real-device delivery/recovery. |
| Customer public business profile → section headings | Below-fold branch and appointment headings have a small once-only arrival; in-view and keyboard-focused headings skip it. The hero, booking controls, and native scroll do not move. Eleven Chromium checks at 320/390 with enlarged text and desktop included restored scroll, reduced motion and missing observer. | Physical-device smoothness and other browser engines. |
| Mobile My Token → stalled QR request | At 320/390 px with enlarged text, the action stays keyboard-reachable, times out after 12 seconds and shows an unconfirmed state rather than waiting forever. An old response cannot expose a code; continued retry requires explicit action. Hide never writes. Five Expo Chromium checks and 93 unit tests passed. | Native behavior and physical-device timeout testing. |
| Customer booking → confirmed single appointment | At 320/390 px with enlarged text, malformed/mismatched responses do not display success or replace the retry key. Confirmed scoped receipts get a brief check cue, live status and direct My bookings link; reduced motion removes animation. Production Chromium plus real API/PostgreSQL verified the dependent appointment flow. | Native-device checks and other browser engines. |
| Mobile Explore → branch details to appointment times | Two [Expo Chromium fixture checks](../qa/browser/mobile-tests/branch-details-times-focus.spec.js) at 320/390 px prove that Go to available times transfers keyboard/touch focus to the selected branch’s current appointments without selecting a time, changing filters, or booking. The control wraps at enlarged text and remains touchable. The batch passed five browser checks and 93 unit tests overall; the optional live-API case was not run. The adjacent [real API branch details case](../qa/browser/mobile-tests/actual-business-opening-hours.spec.js) is separate and does not activate this shortcut. | Use actual disposable API branch/slot data at two distinct branches, activate the shortcut for one, verify focus and the scoped list without any slot preselection, and verify history remains unchanged. Repeat on the installed native candidate for device acceptance. |
| Staff media → local test gallery confirmation | At 320/390 px, a review focuses Cancel first; cancellation returns focus to Review; confirming is a separate action and the announced result stays reachable. Five opt-in Chromium fixture checks passed; no production publication or approval changes. | Actual production identity, scanning, storage, data and publishing policy. |
| Mobile appointment offers → polling and error recovery | At 320/390 px a failed polling read announces unavailable status, removes stale confirmation, and recovers on a fresh read without writing. A definitive acceptance conflict plus a failed refresh cannot leave the previous offer actionable. Nine Expo Chromium checks passed including the existing same-key response recovery. | Native device behavior and production offer delivery. |
| Staff Calendar → week overview | At 320/390 px with enlarged text, the seven day buttons wrap onto two rows with 44 px targets; keyboard focus stays on the selected day while loading, unavailable and empty results are distinguishable. Five Chromium checks passed including Calendar → Reception. | Physical staff devices and screen readers. |
| Mobile group booking → reviewed availability | At 320/390 px, an asynchronously prepared preview moves a keyboard user from the initiating button to the review heading and onward to deadline risk. No checkout request occurs before explicit confirmation, and the same-key lost-response recovery still works. Two Expo Chromium checks passed. | Native announcement and focus behavior. |
| Account → Saved businesses after removal | At 320/390 px with 150% text, a confirmed removal remains announced even if the reconciliation read fails. Stale rows stay hidden, Refresh remains focused, and a successful read restores only verified rows without repeating the removal. Seven Chromium checks passed. | Physical browser and assistive technology. |
| Mobile My Token → cancel entire group | At 320/390 px with enlarged text, keyboard review focuses Keep appointments, and Keep restores the initiating control. Actual Expo Chromium/FastAPI/PostgreSQL verified that review and Keep cause no cancellation; one explicit confirmation cancels only the selected group. | Native access technologies and physical phones. |
| Customer public branch → appointment actions | Production Chromium at 320/390/1280 px with 150% text checked deferred availability, keyboard retry and a real branch/date handoff. Unverified availability does not show the primary booking button; a clearly labelled fallback opens general browsing. Valid branch links do not select or reserve a time. Twenty-five adjacent checks passed. | Physical device and other browser engines. |
| Mobile Explore → recover a rejected dependent booking | At 320/390 px and 26 px test labels, Retry profiles keeps focus during an explicit read, reports checking separately from confirmed removal, and never silently substitutes the account holder. A new attendee and explicit confirmation are required to send another booking. Four Expo Chromium cases passed (including adjacent Profile checks). | Native-device accessibility and real API journey for this particular failure-recovery UI. |
| Staff Reservations → exact reference | Editing to a different reference immediately hides the old booking and its actions; an explicit search is required. Repeated Enter while waiting performs only one scoped read, and Clear returns focus to the field. Four production Chromium checks passed, including 320/390 px at 150% text. | Physical-device and assistive-technology checks. |
| Mobile My Token → reschedule one appointment | At 320/390 px with 26 px labels, a wrong-date result is rejected; retry keeps focus without a write. A definitive unavailable-slot response clears the selection, leaves the original appointment on screen, and requires a fresh explicit choice and confirmation. Two Expo Chromium fixture tests passed. | This specific recovery journey still needs native and real API verification. |
| Public kiosk → issue and reset keyboard focus | At 320/390 px and 150% text, the pending issue button keeps keyboard focus and repeated Enter does not send another request. If still focused at successful issuance, focus moves to Done; manual and 30-second reset return focus from ticket controls to the heading. Six production Chromium checks verified adjacent privacy and translated controls. | Physical kiosk and assistive-technology validation. |
| Mobile My Token → review a proposed appointment | 320/390 px Expo Chromium at enlarged label sizes verified that loading or failed rechecks disable new decisions, inconsistent slot details are not displayed, and changed details under the same proposal require fresh consent. Browsing and recovery never accept a proposal automatically. Three browser tests and four focused unit tests passed. | Native accessibility and real API check for this UI recovery variant. |
| Public Business → pricing and owner onboarding preview | Production Chromium verified visible ₹999 monthly plan and three-day wording at 320/390/1280 px with 150% text, with checkout disabled. The six steps and payment setup are keyboard reachable; narrow enlarged labels use one column. Payment info is explained, never entered or transmitted, and customer-only accounts retain no staff access. | Billing, owner onboarding persistence, payout/payment detail storage, and subscription enforcement are not connected. |

### Mobile waitlist cancellation review

Cancellation now prompts with the selected service and date before any write,
and explains that the waitlist place may be lost without cancelling booked
visits. Keyboard focus moves to Keep and returns to the original action when
the review is dismissed. Only explicit confirmation submits the reviewed
entry version. Existing uncertain-response reconciliation remains read-only.
Verified in Expo Chromium at 320 and 390 px with 26 px labels and 44 px controls;
six targeted unit and six browser checks passed, including a disposable
PostgreSQL test for retaining the waitlist during review, confirmed cancellation,
and preserving an existing booked appointment. Native device behavior was not tested.

### Mobile My Token: appointment check-in validity

My Token shows the server-owned expiry for a same-day code and both endpoints
of an advance appointment-day window. Advance credentials are only displayed
for the verified local appointment date; the window cannot extend into a
different date (the exclusive midnight end is permitted). Malformed responses
show a retry/reception explanation without exposing the credential. Expiry
hides the code without automatically generating another. Expo export,
lint/types, two units and five Chromium fixture cases passed, including
320/390 px, enlarged labels and timeout/late-response/hide recovery. This
change has not been verified on a physical phone.

### Mobile Account security: expired session list

The verified active-session list and any open revoke review disappear when the
earliest displayed session expires. A read returning an expired snapshot is
rejected. No automatic list read or revoke is triggered; the customer can
manually recheck, and keyboard focus returns to the recheck only if a removed
control held it. Nine focused Node checks, five Expo Chromium fixtures
(including 320/390 px at enlarged text with expiry during review), Expo export,
lint and types passed. Native and physical checks remain unverified.

### Guided Business preparation and admin chart period controls

Business preview: each step exposes a keyboard-accessible preparation
disclosure. Payment preparation clearly separates the WINTERFELL monthly
fee from payments customers make to the business. Final-step navigation
opens Account without applying automatically. At 320/390 px with 150% text
and at desktop width, controls stayed within the layout.

Platform Admin: 7/30/90 UTC-day buttons filter only registration chart
and daily counts without more reads; keyboard focus and selected state
are visible, and no overflow was observed at 320/390 px with 150% text
and 1280 px. The scoped disposable API/PostgreSQL journey passed. No
production billing, account changes, or device checks were performed.

Mobile Explore: a matched-but-empty result has a direct recheck and an
advanced-filter reset. With focus on Retry, a pending repeat remains
reachable but does not issue a second read; recovery retains search text
and ordering. Clearing a filter returns focus to its field and clearing
the date clears its dependent finish time. Expo web lint, types, export,
96 mobile units and five Chromium cases passed; the new scenarios
exercised 320/390 px with 26 px labels. No physical/native test ran.

### Account application and My Token recovery

The Account application recovers an unconfirmed result with a deliberate
recheck, holding the draft and keeping keyboard focus on the recovery
control. A matching server result can confirm the exact pending
application without resubmission. 320/390 px at 150% text and the actual
disposable PostgreSQL journey passed; no new permission, billing or
publication resulted.

My Token suspends stale QR, move and cancel controls during appointment
history refresh. Cancellation review puts keyboard focus on Keep.
If a cancellation result is unconfirmed, keyboard focus returns to
Refresh rather than a stale write. Ten Expo Chromium fixtures and one
real disposable API/PostgreSQL cancellation passed, including 320/390 px
with enlarged labels. Native/device behavior was not tested.

### Subscription dashboard and mobile group move

The separate subscription card fits 320/390 px at 150% text and desktop.
The button loads read-only counts on request with keyboard focus intact.
Failed checks and navigation away from the foreground hide figures;
an actual authorized Chromium read used a separate disposable ledger.
Real subscription access remains unchanged.

Mobile group rescheduling validates that the returned preview matches
the exact selected replacements and rejects invalid times, estimates
and risk states before offering consent. Retry keeps focus; verified
review receives it and does not submit. Two 320/390 px enlarged Expo
Chromium fixtures and a real disposable PostgreSQL group reschedule
passed. The actual check confirmed a single atomic change only after
separate deadline-risk and whole-group confirmation. No physical device.

### Reception camera, renewal workload and mobile offer decline

- Reception: real Chromium QR decoder with generated camera frames;
  unrelated then correct QR at 320/390 px with 150% text and at 1280 px.
  Wrong code neither leaves the device nor closes the scanner. Correct
  code stops the video and focuses review, without check-in. The global
  skip link now clips out when not focused and remains keyboard reachable.
  Rehearsal uses synthetic camera input, not another physical scan.
- Platform Admin: renewal workload label reflows at 320/390 px with
  150% text and at 1280 px. Zero, malformed counts, and lost visibility
  remain distinct. One real browser/API/disposable PostgreSQL test checked
  counts and independent grants. This is not production billing evidence.
- Mobile Updates: a mismatched or uncertain decline receipt removes stale
  actions until a fresh read. Focus moves from the retired control to
  Refresh if the user hasn't moved elsewhere. Seven Expo Chromium fixtures
  and one disposable API/PostgreSQL journey passed, including 320/390 px
  with large text and a real versioned decline that didn't book a slot.
  No native-device or live-notification claim.

### Business application handoff and mobile acceptance verification

- Business → Account opens the contextual sign-in or focuses the private
  application panel. Existing pending applications are listed, and a
  different business is a deliberate action. At 390 px/150% text actual
  pending data from disposable PostgreSQL reflowed with a measured gap
  between actions. 320/390/1280 fixtures and two real application journeys
  passed; no public submission or workspace access was granted.
- Mobile Updates: 320/390 px with enlarged text verifies that a wrong
  slot or malformed token cannot show confirmation. Explicit recheck
  keeps the same key and request; only a matching receipt confirms the
  visit. Expo Chromium used fixtures and a disposable real API/PG flow.
  Native-device validation was not repeated.

### Admin directory find and private mobile QR lifecycle

- Platform Admin: find applies to only the currently loaded directory
  page by name/category. 320/390 px enlarged text and desktop fixtures
  check the search controls, no-match copy, next page, focus, denial,
  and obsolete responses. The real disposable API/PostgreSQL browser
  test also filters a returned row without another directory request.
- Mobile My Token: simulated browser pagehide/pageshow events within
  Expo Chromium clear previously shown QR codes and abort pending
  issuance. Return never issues automatically, and an explicit new
  gesture still works. 320/390 px at 26 px text, 44 px controls and
  reduced motion checked. Actual browser history cache traversal and
  native/physical mobile were not verified.

### Business access expectations, verification list, and empty appointments

The Account application explains that a pending application is not
workspace access; verification and the ₹999/month subscription are separate.
In the administrator directory, moving between results pages returns
keyboard focus to the heading instead of a disabled button at the bottom.
Clearing private search when the page is hidden also preserves orientation.
Phone (320/390 px at 150% text) and desktop (1280 px) Chromium checks
covered the affected flows; the real Business application check used a
disposable API/database and verified no additional application or access.

Mobile My Token offers **Find an appointment** only after successfully
loading an empty signed-in history, not during loading or errors. It opens
Explore without booking. Expo web Chromium exercised 320/390 px,
keyboard, reduced motion and 26 px controls; the new action fit without
horizontal overflow and met the 44 px hit-target minimum. No native
device check ran.

### Saved business setup preview

At 320/390 px with 150% text and 1280 px, the opt-in Account disclosure
shows four checklist steps for the selected synthetic pending owner
application. Keyboard focus stays on the disclosure button, which
retains a 44 px minimum touch height. It does not preload progress.
Leaving the page cancels an in-flight read; a late result does not
restore progress or cause a repeat request. Invalid responses show no
saved steps. A real loopback API and two disposable PostgreSQL databases
verified the populated preview and unchanged workspace access.

Mobile Explore shows a refresh-delay message when the offer list is
temporarily rate limited. The focused refresh button stays reachable but
does not send early duplicate reads. Baseline reproduced both 320/390 px
fixtures; the fix honors 60 seconds even after leaving and returning.
The new state fits 26 px controls without horizontal overflow and is
read-only. Fifteen targeted Expo Chromium checks passed. Native untested.

### Setup editing, registration comparison and mobile session privacy

The test-only Business checklist accepts explicit selections and Save.
The read/saved status, checkboxes and actions fit at phone widths with
enlarged text and at desktop width. Confirmed saves require a matching
receipt; conflicts clear the stale controls and provide an explicit
reload. Real Chromium/API and disposable PostgreSQL verified reopening
a saved state, one genuine stale write conflict and deliberate recovery
without changing workspace access.

The admin registration panel compares two complete UTC periods using
the existing allowed snapshot. Missing daily data does not become zero,
and the latest possibly partial day is not used in the comparison.
Layouts and interaction were exercised at 320/390/1280 px. No new API
calls or permissions were added.

Mobile Account browser history checks (320/390 px, 26 px controls,
reduced motion) showed a baseline stale session and then verified it
clears. No revoked session, automatic refresh, or restored stale read.
Tests dispatch lifecycle events; actual browser cache and native device
checks are not claimed.

### Revisiting public Business guidance

Previously opened guidance now remains open when customers revisit a
setup step, and Restart clears remembered disclosures. Keyboard focus
still moves to the selected heading. Tested at 320/390 px with 150% type,
1280 px desktop, reduced motion, minimum 44 px action height and no
sideways overflow or writes. A real disposable API/PostgreSQL journey
also verified the guide still opens only the existing pending
application. Checkout and activation remain off.

### Mobile booking confirmation and explicit recovery

Explore no longer shows success from a mismatched receipt. An uncertain
request stays recoverable after closing the sheet; one explicit retry
uses the original request and key. Verified success is brought into
view without motion and links directly to My Token. The 320/390 px
fixture tests covered enlarged text, keyboard and no sideways overflow.
An actual Expo browser/API/disposable PostgreSQL run verified a real
appointment receipt with business-local finish-by time and subsequent
rescheduling. No native-device behavior was verified.

### Subscription composition and missing public illustrations

The test subscription status widget pairs counts with an active-or-grace
share and UTC snapshot time. The share is not shown for an empty ledger.
Checks at 320/390 px with enlarged text and desktop verify no overlap,
as well as denial for an ungranted account in the real disposable
PostgreSQL scenario. No additional data fetch or permission was added.

Public business profile now renders a contained placeholder if a
bundled illustration fails. The layout stays sized, and the appointment
link is still usable at 320/390/1280 px. Checked a normal image load,
synthetic blocked image, 150% text and reduced motion; no customer or
business photo rights or production gallery checks were involved.

### Exact reservation result focus and uncertain mobile decline

In Reservations a successful exact lookup sends keyboard focus to its
result heading only if the initiating field or button still owns focus.
A late result does not interrupt another task; older results remain
read-only, and clearing the lookup returns to the field. The Business
Workspace heading/refresh row now wraps at enlarged phone sizes instead
of pushing Refresh beyond the viewport.

My Token distinguishes an unconfirmed proposal decline from a confirmed
one. The deliberate Check proposal status action reads the server without
sending another decision. The recovered result and the existing booking
were verified after deliberately dropping one successful response in an
isolated browser/API/PostgreSQL test. Native runtime remains unverified.

### Read-only proposal recovery, staff count retry, and family review

Customer web now verifies an uncertain decline by reading status. Exact
proposal identity matters, untouched proposals keep their original
labels, and the review provides a keyboard-accessible recovery action.
Mobile shows a named Archive review for an exact dependent, defaults
focus to Keep profile, restores focus on dismissal, and clears the
pending review on leaving Profile. Tested with enlarged phone text and
reduced motion. Staff waitlist retries preserve focus/filters and avoid
displaying a misleading zero from invalid rows. No extra decision,
archive or booking occurs as part of these recovery controls.

### Booking date, waiting-room reconnect and rating save feedback

The date above customer availability remains business-local and explicit
while the calendar's visible month changes. Tests at 320/390 enlarged
text and desktop checked the date heading, clearing stale time selection
on date change, and zero booking writes during browsing. The waiting
room provides one reachable Try again action during a transient outage,
drops stale tokens and only moves keyboard focus when it still owns it.
320/390 enlarged text and reduced motion were checked.

Mobile Visit Rating presents saved and unsaved stars separately and
returns keyboard orientation to the verified saved message. Editing
again clears the old confirmation. Checked 320/390 touch/keyboard,
including a real Expo browser/API/disposable PostgreSQL uncertain save.
No physical-device behavior was verified.

### Waitlist leave review and mobile appointment arrival

Customer web now shows a specific service/date and the safe Keep my
place action before a waitlist removal. Leaving is one explicit,
versioned request; retaining the place sends no request. Larger text at
320/390 px and desktop, keyboard, and an actual isolated API/PostgreSQL
cancellation were exercised. Booked appointments are separate.

Mobile My Token explains that reception must confirm arrival after
the QR is shown, then distinguishes checked in from in service.
Chromium decoded the rendered synthetic QR pixels and exercised both
status changes, narrow widths, increased text and reduced motion.
A failed refresh hides stale guidance. This is an Expo web fixture,
not a physical camera or native runtime verification.

The assigned counter workspace now labels the next action from Hold to
Resume, Start and Complete. Resuming is separate from starting and the
existing protected start time remains in force. The same counter panel
retains keyboard orientation through Resume and Start without moving
pointer focus or animating live updates. The narrow operator layout uses
compact gutters and stacked targets; the customer-view link remains
visible. Tested at 320 px with 200% text, 390 px at normal/enlarged text,
desktop, keyboard and reduced motion.

### Branch appointment preview and signed-out Updates

A busy business-wide preview can omit an active branch. The branch page
may now read the projected business day and show its matching published
appointments only. The day used for the query is not displayed as a
competing date; visible times use the branch timezone. Keyboard retry
stays scoped, and no appointment is selected or created. Verified with
enlarged text at 320/390 px and desktop; real disposable API evidence
includes a simulated miss of the bounded first preview.

Mobile Updates now gives signed-out visitors a direct, keyboard/touch
path to Profile sign-in. Existing private appointments and push settings
are not shown or requested until authenticated. Unverified restored
sign-in can be rechecked without exposing private data. 320/390 px Expo
web fixtures covered this without requesting permission. Physical device
or push delivery is not verified.

### Appointment closure review

Configuration asks the owner or manager to review the exact date and
timezone before closing or reopening. Booked visits remain in place and
walk-ins are unaffected. A mismatched receipt cannot report success or
repeat the write. A failed recheck hides stale actions until refreshed.
The new responsive CSS is limited to Configuration on narrow phones.
Chromium checked 320 px at 200% text, 390 px at 150%, desktop, keyboard
review and adjacent navigation; the review controls stay at least 44 px.
Separate disposable PostgreSQL API checks verified closure behavior,
including a closure added after a reschedule proposal.

### Kiosk cooldown, rating refresh and mobile finish-by clock

A server-confirmed kiosk cooldown tells the visitor that no ticket was
issued and preserves keyboard orientation. A held key does not auto-retry;
after the wait only an explicit action with the same key can issue. Browser
checks at 320/390 px with enlarged text and desktop covered replacement and
revoked links; real loopback API verified cooldown and same-ticket recovery.

The public business profile hides old rating counts when stale while
keeping business details usable. A guest can retry its exact scoped read
without seeing old numbers or a false empty state. Verified at phone
and desktop widths with enlarged text and an anonymous profile read
against the real scheduling API and disposable PostgreSQL.

Mobile group rescheduling shows the applicable time zones on dates and
finish estimates. A new replacement zone requires entering an edited
deadline again; no implicit conversion of typed local time occurs.
Expo browser tests used synthetic data at 320/390 px. Physical/native
operation remains unverified.

### Slot conflicts, calendar page recovery and mobile group cancellation

A definitive slot conflict clears the previous choice and deadline
consent, keeps the same business-local date and focuses the summary.
An explicit scoped refresh does not book. The rejected slot is suppressed
for the lifetime of this open sheet; a new choice still requires
explicit confirmation. Ambiguous responses retain the old retry path.

Staff Calendar keeps the loaded count distinct from a filter with no
matches, and distinguishes that empty result from an unavailable page.
A stable keyboard pager can return to an earlier page without changing
the date or applying a booking action. Adjusted phone spacing bounds the
calendar on enlarged narrow screens.

Mobile group cancellation accepts only a complete response for the exact
group and all its reviewed member versions. An ambiguous response stays
unconfirmed across close/reopen and does not auto-retry. A real
Expo-browser/API/PostgreSQL cancellation left a separate appointment
unchanged. Physical and native behavior remain unverified.

### Unverified public ticket and private group/reception actions

Anonymous Ticket Status rejects impossible business dates and a changed
number/date for the same QR reference. The unverified state hides both
old and suspect details and offers a localized read retry. Revocation
still closes the page; valid polling can show the current ticket again.

The mobile group and individual appointment controls for its exact
members pause after a pending or ambiguous cancellation. Collapsing the
review or receiving missing/unchanged rows does not lift the hold.
Only a positive match in the group receipt and fresh appointment
history releases it; unrelated appointments remain editable. Tests
used Expo browser fixtures and a real disposable PostgreSQL/API visit.

For reception QR, a success receipt must match the reviewed reference
and requested state (Checked in versus In service). An unknown result
focuses the short review reference and recommends reading Reservations
before another action. Camera permissions and server-side validation
are unchanged, and no automatic repeat POST occurs.

### Professional refresh, business next steps, and empty billing

Mobile Explore now lists professionals from the selected branch,
service and finish-by scope. A withdrawn selection clears the draft
once and remains cleared if the time reappears. The fallback explicitly
changes only the professional filter, without choosing a time or
booking. Expo browser checked enlarged 320/390 px and reduced motion;
an actual disposable API verified scoped published availability.

The public guide distinguishes a first application and a pending one.
It links to the existing Account screen and warns that payment won't
activate access. Shorter copy and narrower nested gutters keep the
phone panel readable without shrinking the text.

The test admin subscription page presents one verified empty result
with the UTC timestamp, rather than a chart of zeros. A populated
ledger can still have a measured zero; unavailable or denied data does
not become a verified empty state.

### Mobile Updates → exact visit from deadline warning

The warning links directly to the matching active appointment in My
Token. Expo Chromium fixtures at 320/390 px, 125% scale and reduced motion
confirmed keyboard focus reaches that appointment, the route is consumed
once, and no writing action opens or runs. This navigation does not alter
the appointment or imply that the finish estimate is guaranteed.
Physical/native accessibility and device scrolling remain unverified.

### Queue Command → filter recently closed tickets

At 320 px/200%, 390 px/150% and desktop, the queue history selector
remains keyboard-operable and the regular staff nav, controls and metric
labels fit. It filters the loaded results without another request and
names the latest-50 cap instead of implying old matches cannot exist.
The actual disposable API test includes both completed and cancelled
tokens, and preserves a separate waiting token. Physical devices remain
unverified for this change.

### Customer booking → recover a withdrawn availability preference

When refresh invalidates a previously selected location, service or
professional preference, the normal sheet does not silently broaden or
select a new time. A compact Clear filters action appears only in that
state, retains business/date/profile scope, clears draft time and risk
consent, and returns keyboard focus to the service heading. Chromium
fixtures tested 320/390 px at 175% and desktop at 150%, reduced motion,
full paragraph and focus-ring containment, and zero booking writes.

### Mobile Home → recover a private active appointment

A failed appointment-history check no longer shows stale booking details
or its reference. The focused retry checks only appointment history,
preserves public discovery and does not invent a time when the estimate
is unavailable. Expo-web fixtures at 320/390 px and 125% size verified
keyboard and touch, reduced motion, a single read and no mutation.

### Public profile → expiring branch and professional comparisons

When the focused comparison link expires, preserve focus on its own
panel and let the next Tab reach that panel’s Refresh button. Do not
steal focus from elsewhere on the page. Production Chromium at 320/390
px and 175%, plus desktop at 150%, verified containment, reduced motion
and removal of stale actions. Physical-device assistive checks remain open.

### Platform Admin → verified overview recheck

A focused control in Business Insights hands focus to the stable
Refresh button while no snapshot is shown. Success restores the same
control and selected range only if the user is still on Refresh;
unauthorized or failed reads do not re-expose figures. An actual
disposable API/PostgreSQL run verified the visibility-triggered
recheck, trend-control restoration and unrelated account denial.
At 320 px with 200% text, smaller chart gutters keep complete words and
the focus indicator visible without shrinking text. The 390 px and
desktop comparison layouts and no-stale-state checks passed again.

### Mobile Profile → dependent archive result

At 320/390 px and 125% size, synthetic Expo Chromium verified that
confirmed archive and unconfirmed completion have distinct outcomes.
Keyboard focus can move from a completed confirmation to its result
without stealing focus elsewhere. No repeat write is sent, other
profiles remain usable, and existing appointments are not changed.
Native focus and physical-device gestures were not exercised here.

### Web My bookings → verify the cancellation result

Chromium at 320/390 px and 175%, and desktop at 150%, verified exact
receipt identity and version, blocked stale or mismatched replies,
and kept the confirmation outline and explanatory text contained. The
keyboard returns to My bookings after a confirmed cancellation only if
it was on the confirmation. Actual disposable API/PostgreSQL confirmed
that archiving a dependent does not cancel a visit; a separate explicit
cancellation moves just that booking to history.

### Staff Reservations → recover a timed-out reference lookup

The lookup times out after ten seconds and preserves the typed reference
and keyboard focus. Retry is deliberate, read-only and scoped to the
selected business; late stale replies do not restore actions. At 320
px and 200% text the header now wraps instead of spilling horizontally,
with 44 px or larger lookup controls; 390 px and desktop also passed.
Actual disposable API/PostgreSQL confirmed retry and identical
references safely separated between two synthetic businesses.

### Mobile Explore and Updates → waitlist handoff

The manual disclosure announces expansion and focuses the entries
heading. The Updates offer shortcut focuses the offers heading once and
does not open a review or accept an offer. 320/390 px Expo Chromium at
125% with reduced motion verified keyboard and touch, no overflow and
zero writes from navigation. A real disposable mobile browser offer
flow still requires explicit review and confirmation before booking.
Native handset focus/scroll remains open.

### Anonymous waiting room → actions for call states

Called and Called again instruct the visitor to go to the numbered
counter. On hold says to wait; Serving says service is underway. The
board still publishes only anonymous tokens and counters. Chromium
verified 320/390 enlarged and desktop layouts, keyboard reconnect,
and a real disposable PostgreSQL hold/move/recall. No polling, queue
rules, identifiers or motion were added.

### Pending business → continue the saved setup checklist

The test-only resume action focuses the next incomplete *saved* item.
It does not select or save the checkbox. Completing the list does not
change the application. Production-built Chromium checked 320/390 px
at 175%, desktop at 150%, reduced motion, keyboard and containment.
Real disposable application and preparation databases verified the
same scoped path, unchanged workspace access and no request on jump.

### Staff Calendar → Today across business midnight

At 320 px/200%, 390 px/150% and desktop, Kolkata midnight leaves the
chosen day alone until the staff member activates Today. Two scoped
reads and no writes were observed; focus remains reachable and no bars
or labels spill. Adjacent actual disposable PostgreSQL proposal
verification preserves the original appointment until customer consent.

### Customer Discover → business text excluded all scoped results

Only a text miss over a successful nonempty scope offers Clear business
search. It restores keyboard focus and preserves service, locality,
business date and finish time, without new reads, writes or booking
selection. 320/390 at 175% and desktop at 150% Chromium verified the
compact card, contained focus outline, reduced motion and distinct genuine
catalog empty/recovery states.

### Mobile My Token → exact staff proposal acceptance receipt

The app verifies the new booking, business, exact reviewed slot/time,
timezone and confirmed status before replacing the original in history.
A mismatched response retains the prior card and offers one deliberate
same-key, same-consent check. 320/390 px Expo fixtures distinguished this
from verified success and verified keyboard/touch and no overflow.
Real disposable PostgreSQL proposal acceptance and decline also passed;
native hardware and provider delivery remain unverified.

### Mobile Explore → verify budget results

A missing or out-of-budget listed price in a budget-scoped read is
treated as a failed read, not as an empty result. Scoped retry preserves
budget and other filters, while clearing reveals ordinary discovery.
An unlisted price is not shown as zero. Expo Chromium at 320/390 px and
125% with reduced motion verified keyboard/touch, no overlap and zero
writes. Three adjacent disposable PostgreSQL pricing/filter cases
passed; native phone and live payment remain out of scope.

### Public branch → hours and the appointment preview

The public hours block links to its existing branch preview and explains
that opening hours are not appointment times. The action is available
whether hours are provided or not and carries no booking write or new
read. 320/390 px at 175% and desktop at 150% confirmed keyboard/focus
geometry and reduced motion. Actual disposable PostgreSQL confirmed
owner-published overnight opening hours and the preview handoff.

### Staff Access → uncertain removal outcome

An unconfirmed result stops the UI from offering another removal until
a deliberate scoped roster refresh succeeds. It never declares success
from absence in a bounded list. Failed refresh does not restore stale
actions. 320 px/200%, 390 px/150% and desktop browser fixtures checked
keyboard focus and one original POST; existing step-up fixtures still
pass. Staff access and owner-protection headings now wrap on phones.
No device or actual authorization-provider verification in this slice.

### Mobile My Token → explain who scans the appointment QR

Before issuance, customers see that reception scans the code and help
is available if they cannot show it. The issued-code panel distinguishes
the next action from its validity window. Eight Expo Chromium fixture
cases passed; 320/390 px enlarged text, touch, keyboard and reduced
motion enabled. No camera, native issuance or production claim.

### Staff Locations → directed branch travel conflict

Keyboard focus enters the confirmation group, returns after cancellation
and moves to Refresh after a stale response without retrying the write.
Refreshing the current direction requires a new review and confirmation.
Three fixture cases checked 320/390 px at 150%, desktop, and reduced
motion. Eleven adjacent disposable PostgreSQL travel/group checks passed;
browser transport recovery was fixture-tested, not a production test.

### Customer booking sheet → verified empty date

An empty date offers a keyboard route back to the calendar without
selecting another date or booking. A successful empty refresh keeps
browsing filters while clearing the old appointment and its risk
consent; a later poll does not reselect it. The existing waitlist route
remains. 320/390 px at 175% and desktop were checked with reduced
motion and focus. The narrow calendar grid, toolbar and input now
fit the scroll region without masking horizontal overflow. Actual
disposable PostgreSQL verified the adjacent competing-slot recovery.

### Renewal workload
The subscription dashboard shows active businesses whose subscription
ends in the next seven days separately from businesses already in grace.
It distinguishes verified zero from an unavailable or empty ledger and
does not imply that a reminder was sent. Chromium checked 320/390 px at
150% text, desktop, keyboard activation and denied/malformed responses.

### Past appointments and assigned-counter recovery
Mobile My Token shows the newest five past appointments first, with
keyboard-operable older batches and a return to the newest five. The
history disclosure exposes its expanded state on Expo Web; revealing
older rows triggers no new history request. Five Chromium checks passed,
including 320/390 px at 125% text with reduced motion and adjacent rating
fixtures. Expo export, lint/types and 105 mobile units passed. Native
hardware and assistive-technology validation are still open.

After an uncertain assigned-counter mutation, the staff workspace hides
the previous controls and focuses a single refresh action. A failed read
keeps writes unavailable; a successful read shows current state without
repeating the original action. Verified with dropped and 503 responses in
Chromium fixtures, including 320/390 px at 175% text with reduced motion.
This slice did not change the counter API.

### Customer Account active sessions
The browser marks the current session and reviews only another session
before sign-out. Keep session gets initial keyboard focus; Escape
returns to the originating action. An uncertain result clears stale
controls and requires a fresh read without replaying sign-out. Final
fixtures checked malformed or unavailable data and responsive keyboard
recovery at 320 px/200% and 390 px/175%; adjacent Account reflow
passed through desktop.
A real disposable API/PostgreSQL scenario signed out a second
authenticated browser even though the response was lost, kept the
current browser signed in and recovered with one explicit read.

### Mobile group receipt review
My Token announces collapsed/expanded state for the receipt rather than
marking it selected. The appointment count is visible before opening,
and keyboard focus stays on the disclosure. Four Expo Chromium fixtures
passed for group cancellation/rescheduling and 320/390 px at 125%
text with reduced motion. No network or consent flow changed. Native
device and real screen-reader verification remain open.

### Customer availability and staff week/day navigation
A chosen time that becomes unavailable clears the selected time, deadline
and consent even if other times remain. Browsing preferences survive a
read failure; the customer must choose again after recovery, not restore
the previous choice automatically. Chromium fixtures covered a 503,
320/390 px at 175%, and 1280 px at 150%.

The staff calendar carries the selected weekday into the next or previous
week. Day view moves the week only when stepping past its visible edge.
Keyboard tests at 320/390 px with 150% text verified the exact dates and
no schedule writes; related calendar and reception fixtures passed.

### Reception QR lookup timeout
A stalled read-only QR lookup times out after ten seconds. The
code stays entered, focus returns to the field, and recovery
requires an explicit Review again. A late response cannot replace
the new review. Production-build Chromium fixtures at 320/390 px
and 175% text checked reduced motion, focus and zero write calls.
Adjacent camera simulation still works; no new physical-device
or production result is implied.

### Profile preview expiry and mobile offer review
When a public preview expires with focus on a contextual booking link,
business, branch and professional profiles restore focus to the
relevant preview or page. The expired business preview distinguishes
refreshing available times from browsing other appointments. Production
Chromium checked 320/390 px with 150% text and reduced motion.

Declining a mobile offer now requires confirmation. Keep offer gets
keyboard focus first; abandoning the review does not release it. The
authorized real disposable API flow confirmed actual accept and decline,
and seven other Expo Chromium fixtures covered narrow enlarged layouts,
focus and uncertain replies. Native hardware remains unverified.

### Directory and staff offer history paging
The verification directory can go back to a recently visited page in
the same filter using a fresh GET. It stores only a bounded list of
cursors and discards it on filter change or close. Chromium covered
320/390 px at 175%, keyboard focus, and the exact sequence of page reads.
Staff offer history now retains focus on its numbered heading when a
page loads or fails. A read-only refresh retries that page. Chromium
covered 320/390 px at 150% and reduced motion; neither flow writes data.

### Mobile saved business availability
A pending read belongs to one saved business. Removing that business
cancels its read, preventing late data from opening a booking sheet.
A failed lookup keeps the focused retry action. Expo Chromium tested
320/390 px at 125%, reduced motion and a synthetic 503, with no new
write except the customer's explicit saved-list removal. Native
runtime remains unverified.

### Customer reschedule read timeout
An unanswered availability lookup now times out after ten seconds.
The chosen business date stays selected, keyboard users can reach
the explicit retry, and late results cannot replace a newer review.
No appointment changes until explicit confirmation. Production-build
Chromium exercised 320/390 px at 200%/175%, reduced motion and
adjacent tablet and desktop layouts.

### Web past appointments
My bookings now shows the five newest past appointments first. The
customer can reveal more in batches or return to five. Keyboard focus
remains reachable when the reveal action disappears. Production
Chromium at 320/390 px and 150% text with reduced motion verified
the list boundaries, no overflow and no added reads or writes.

### Business preparation review
The final review shows how many guidance sections the user opened
and links to unopened sections with keyboard navigation. This count
is session-local and is explicitly not readiness, application filing
or publication. Chromium checked 320/390 px at 175% text, reduced
motion, restart and zero writes.

### Branch inventory and mobile dependent retry
An uncertain inventory write or stale version requires a fresh,
tenant-scoped read before staff can edit again. Reads retain the selected
resource branch and do not replay the original change. At 320 px and
150% text a long archived branch label no longer overflows the selector.
Chromium also checked 390 px, reduced motion and a failed first refresh.

Mobile dependent-profile loading times out after ten seconds. Late
results are ignored; existing retry is keyboard reachable and read-only.
Ten Expo Chromium fixtures, including 320/390 px at 125% text and
reduced motion, passed. Native devices were not tested.

### Mobile filtered discovery timeout
Filtered Explore stops a stalled read after 12 seconds and offers a
deliberate retry with the existing filters. Polling does not retry the
timed-out request by itself and late results are ignored. Expo Chromium
verified keyboard access at 320/390 px with 24 px text, reduced motion,
and no mutations. Native runtime remains unverified.

### Keyboard handoff after verified booking
After a verified single booking closes its active sheet, focus moves to
the confirmation link; activating it moves focus to My bookings and
preserves same-page navigation. An uncertain result or a response to a
no-longer-focused page does not take focus. Chromium covered 320/390
px at 150%, reduced motion, an invalid receipt and deliberate retry.

### Counter assignment review cancellation
Cancel and Escape in the authenticator review return keyboard focus to
the same assignment action and preserve the selected staff member.
Cancelling even while verification is pending does not assign staff.
Chromium checked 320/390 px, 150%, reduced motion and the original
scoped proof checks. At 320 px the control header wraps instead of
extending the page. No authorization changes.

### Mobile appointment QR fit
The QR now uses whole cells fitted to the measured card content width
rather than the device width. Its quiet zone remains visible. Expo
Chromium decoded the fixture at 320 px at 125% and 200% zoom and
390 px at 200%; Checked in and Serving remained distinct, and issue
still required an explicit action. This was not a physical camera or
native-device test.

### Web waitlist offer release
Declining a web offer now requires explicit confirmation. Keep offer
gets first keyboard focus, and Keep or Escape restores the original
action. The review clears when the disclosure closes and stale or
expired offers cannot be acted on. Chromium verified the exact one
decline request only after confirmation at 320/390 px, 150% text and
reduced motion. No appointment is created by declining.

### Test owner authenticator stages
The explicit test-only owner panel hands keyboard focus to the relevant
step and returns it to the initiating action on close. It accurately
directs a previously enrolled test owner to test recovery instead of
saying no recovery exists. Chromium used 320/390 px, 150% text and
reduced motion. No real identity proof is sent and production enrollment
and recovery remain disabled.

### Waitlist recovery, opening-hour range focus and Updates
An unconfirmed web waitlist join or cancellation disables further
changes until a deliberate, successful read. Customer service/date
choices survive. Chromium at 320 px/200% and 390 px/175% covered a
failed first read and no replay of either operation.

In the staff hours editor, adding a second range focuses its opening
time; removing restores the Add button and preserves the first range.
Chromium checked keyboard access, reduced motion and no draft writes
at 320/390 px and 150%. Public hours display is unchanged.

Mobile Updates distinguishes first loading from verified empty and
keeps last verified results during routine background polling. Eight
Expo Chromium fixtures, including 320/390 px at 125% and reduced
motion, checked no mutation. Native and notification delivery
remain untested.

### Mobile rating drafts and private scan retry
Mobile distinguishes the saved rating from the pending selection.
Discard restores the saved score (or no selection) and returns
keyboard focus without reading or writing. Expo Chromium at 320/390
px, 125% and reduced motion checked reachable 44 px controls and
no overlap. The native runtime remains unverified.

Private scan status times out after ten seconds. No review action is
offered until a deliberate scoped recheck succeeds; late responses
are ignored. Closing returns focus to the same photo. Production-build
Chromium at 320/390 px, 150%, reduced motion tested read-only recovery
with synthetic inputs, not a real scanner.

### Scoped service reset
All services clears only the in-sheet service filter and any selected
visit. It retains the selected branch and compatible professional;
profile-origin sheets label it All matching services and keep the
profile scope. The control remains focused even for one service.
Chromium verified 320/390 px, 150%, reduced motion and no extra catalog
read or mutation.

### Web dependent-profile timeout
The Account dependent-profile read times out after ten seconds and
lets the user explicitly recheck before managing profiles. Forms stay
unavailable until the correct session's result is verified. Chromium
at 320/390 px, 150% and reduced motion checked a late response,
read-only retry and subsequent keyboard reachability.

### Rolling generation review
Stop and Resume review the current rule inline rather than freezing
the workspace in a browser confirmation. Keep gets keyboard focus.
A changed rule cannot be confirmed from the older review; staff
must close it and check the current rule. The form now wraps its
heading controls on narrow enlarged screens. Existing bookings
remain unchanged.

### Mobile group member retry
A stalled replacement-date lookup times out after ten seconds for the
affected member only. Retrying keeps that member's date and sibling
choices. The date and retry controls wrap entirely inside the member
card at 320/390 px with 24 px text, maintaining full accessible
appointment names. Four Expo Chromium checks tested no clipping,
keyboard focus, and no partial moves or writes. Native runtime is open.

### Service mode, proposal feedback and mobile session privacy
An uncertain service-mode write requires a scoped read of the current
service before an owner can make another change. The UI accepts only
the expected service, mode and next revision; failed reads do not
unlock writes. Chromium tested 320/390 px, 125% text and explicit retry.

Customer proposal feedback and Check acceptance stay together and
reachable after an uncertain response. Keyboard focus is not stolen
after the user moves away; the original same-key and consent rules
continue to apply. Chromium tested 320/390 px at 200%/175%, reduced
motion and no write without explicit acceptance.

On mobile, Hide session details clears shown devices and an unsubmitted
revocation review without making a request or signing out. Reopening
needs a fresh explicit check. Nine Expo Chromium fixtures and 105
mobile units passed; native devices were not tested.

### Proposal receipt, reservation board and mobile QR recovery
Customer proposal acceptance does not display a move until the verified
receipt matches the reviewed replacement and attendee. An uncertain
response preserves the original and offers an explicit same-key retry.
The outlined retry control has space before the next card at 320/390 px
with 200%/175% text and reduced motion.

Blanking or clearing a reservation reference cancels its pending read
and restores the same-business board without a write. Invalid input
focuses the reference field. Chromium checked 320px/200% and 390px/150%,
plus adjacent scoped lookup and timeout behaviors.

Mobile uses local actionable QR failure messages instead of exposing
arbitrary server diagnostic text. Retry stays explicit and expired
sessions retain their existing behavior. Eleven Expo Chromium fixtures
at 320/390 px tested error, visibility and expiry behavior; real phones
and native runtime remain unverified.

### Calendar action rail and mobile Explore categories
Calendar Day groups Reserve at reception and Review replacement inside
the same interval. A container breakpoint uses the actual room beside
the sidebar. Chromium at 320/390/768/1280 px with enlarged text verified
label fit, touch target height, Tab order, and the proposal review.

Explore now displays categories from the verified filtered results and
retains an already-selected category when it has no results. The wrapped
choices expose selection and keep separate service and area filters when
All is selected. Synthetic Expo Chromium covered 320/390 px with
enlarged text and reduced motion. No native device coverage.

If a focused keyboard retry disappears from Ticket status, the page moves
focus to the title and reveals it immediately when outside the viewport.
At 320/390 px with 250% text and a short viewport, Chromium checks a
visible title start, a visible focus ring, scroll access to remaining
text, and no horizontal overflow. Background recovery does not move
focus away from the language control. Ticket reads remain anonymous.

### Unreported registration days and shared appointment-preview links
The admin chart does not draw a line across unreported UTC dates. A text
annotation distinguishes missing observations from reported zero, and the
table shows only reported days. The presentation changes no reported
total, approval or subscription state.

An incoming public branch link can land on the appointment-preview
heading once its independently verified branch data appears. It honors
the user if they already moved focus while the data loaded, leaves
clearance below the sticky navigation, and performs no extra lookup or
booking action. Narrow and desktop browsers are covered separately from
physical devices.

### Waiting-room checks and waitlist recovery
The waiting-room display now announces an active connection check separately
from waiting to retry. Its reconnect control retains keyboard context and
keeps stale token information hidden. Large display and narrow enlarged-text
checks use token-only synthetic fixtures.

Staff closed-offer history ends a stalled read after ten seconds and offers a
manual refresh of that same page. The late result does not replace the error
and there is no automatic retry or mutation. Mobile waitlist focus lands on
the entries heading if the final page removes the currently focused Load
older button; it leaves focus alone if the user already moved it.

### Kiosk rechecks, staff options, and rating recovery
The kiosk's manual status check keeps its keyboard target and prevents
duplicate reads while checking. If a verified open link replaces that
target, it gives focus to the ticket action only when the user remained
on the original control. No new issuance, polling, or grant behavior.

Staff recovery options end a stalled read after ten seconds and provide
an explicit same-reason retry. Error feedback stays by the retry control
at narrow enlarged widths. Rechecking does not produce a reservation
mutation or trigger another read without consent.

A mobile rating write that cannot be confirmed after ten seconds shows
uncertainty and requires a deliberate read before another save. The late
response does not imply success. This is verified in Expo Chromium, not
a native-device release.

### Whole-group confirmation and safe account controls
Web and mobile check the entire confirmation receipt against the submitted
group before showing success. A lost, partial, or contradictory receipt
keeps the existing manual recovery and same request key. Neither client
announces a partially confirmed group. Actual loopback group checkout is
verified separately from synthetic response tests and physical devices.

The test-only saved business setup retries its scoped read in place. It
keeps keyboard context during the read, does not send duplicate requests,
and leaves publishing, verification, and workspace access unchanged.

The dependent archive review focuses Keep profile first. Canceling review
returns focus to the same profile's Archive control without a request.
Small-phone, enlarged-text Chromium checks verified the controls fit and
can be operated by keyboard.

### Branch hours, saved-business state, and proposal expiry
Branch Hours validates the expected branch, version and normalized
intervals before confirming a save. A contradictory response leaves
changes locked until a deliberate protected inventory read.

A saved-business removal that is contradicted by the returned list
shows an explicit refresh without misreporting the list or replaying
the removal. Keyboard context remains on recovery.

On mobile web, when a proposal disappears from Updates, keyboard
focus moves to the current status only if the removed button had
focus. If the customer moved focus elsewhere, it stays there.
No native-device or push delivery acceptance is implied.

### Past reference search, counter roster, and dashboard restoration
My Token can find an exact appointment reference among loaded past
appointments. It shows all exact matches across businesses, does not
filter upcoming visits or fetch on typing, and labels failed or missing
history truthfully. Clear returns focus to the input, and closing the
list clears the reference. Expo Chromium is not native-device acceptance.

Service Counters distinguishes an accepted change from a roster read
that could not verify it. Manual refresh is read-only and stale controls
stay hidden. The test-only admin subscription panel clears its last
snapshot on browser restoration; an explicit read establishes current
values. Browser lifecycle events were simulated.

### Booking time, staff waitlist and Explore accessibility
- Booking keyboard recovery: when the selected-date availability poll removes
  the focused time, focus reaches the time heading; focus already moved by the
  user is not stolen. No slot is auto-selected and no write occurs. Chromium
  fixture coverage at 320/390/1280 px with enlarged text and reduced motion.
- Staff waitlist: a stalled count ends after 10 seconds and a manual retry
  retains service, day, and the focused View waitlist control. A delayed empty
  response cannot replace the recovered result. Chromium fixtures at 320/390
  px with 150% text and reduced motion.
- Mobile Explore: radio choices use a single tab stop, arrow/navigation keys,
  and at least 44 px touch targets. Expo web Chromium at 320/390 px with 125%
  zoom and reduced motion checks keyboard and touch interaction and no
  overflow or writes. Native and physical-device behavior remain unverified.

### Professional profile booking and credentials
A professional-specific booking action is shown only when the current
verified availability supports a scoped handoff. Otherwise the action
clearly browses general times and the profile describes specialty as
business-listed rather than verified credentials. Expiring data clears
the old action without losing keyboard context; a deliberate fresh
read can restore the correct professional, business and day. Production
Chromium fixtures verified 320/390 px at 150% text and reduced motion,
including focus, no horizontal overflow and no booking writes.

### Calendar review conflicts, dependent list and mobile branch selection
- Staff calendar keeps the stale proposal dialog closeable and keyboard focus
  reachable when authoritative refresh removes a reviewed interval. No
  stale write or automatic reactivation; a deliberate fresh review is needed.
  Chromium verifies 320/390 px enlarged text and adjacent responsive review.
- Dependent profile writes time out after 10 seconds; a contradictory or
  ambiguous receipt clears unverified rows and prior draft consent. Explicit
  read-only refresh restores a verified list before more actions. Chromium
  fixtures include narrow keyboards, large text, delayed results and no
  automatic replay.
- Mobile branch changes retain the selected service and professional but clear
  the old time. Unavailable services remain selected until the user chooses
  Any service. At 320/390 px, Expo Chromium used 125% zoom and reduced motion
  and verified no overflow or booking writes. Physical/native behavior is open.

### Kiosk receipts, verified budgets and mobile proposal reads
- A kiosk shows no issued number or ticket link from an incomplete,
  contradictory or incorrectly shaped success reply. A deliberate retry
  uses the same request key; a verified receipt puts focus on Done. Phone
  Chromium fixtures used 320 px at 200% and 390 px at 150%.
- Booking discovery keeps business search and budget when an inconsistent
  response is hidden. Apply budget again retries the exact query. The
  listing copy distinguishes a ₹0.00 price from an unlisted price.
- My Token keeps explicit proposal refresh reachable when a read stalls.
  At timeout the old snapshot cannot revive the old review, and the
  next verified proposal needs new consent. Expo Chromium covers narrow
  enlarged text/reduced motion and no write before consent. Physical
  device acceptance is still open.

### Staff invitation, account security and registration evidence
- After an uncertain staff invitation, the pending list must be verified
  through a deliberate read-only check before another invitation. Draft
  identity is cleared, recipient identity remains private in the list,
  and no write is replayed. Chromium fixtures exercise 320/390 px, large
  text and keyboard recovery.
- Mobile account security waits for a consistent device-session list
  before confirming a revocation. If the same target still appears or the
  current session identity changes in the response, the app withholds stale
  rows and gives a read-only retry. Expo Chromium verifies 320/390 px larger
  text and no duplicate write; native devices remain unverified.
- Admin registration periods only show verified totals for complete data.
  A missing comparison does not suppress a genuinely verified complete
  count. The 90-day coverage limit is explicit; the newest potentially
  partial UTC day never enters a comparison.

### Inventory receipt, booking retry and public waiting-room restoration
- Staff equipment confirmations validate the intended resource/branch and
  resulting version, then require an explicit verified inventory read
  after ambiguous responses. The resource card reflows instead of clipping
  at 320 px with 200% text. Paired narrow Chromium fixtures check keyboard
  recovery, no automatic replay and no overlap.
- Mobile single-booking recovery keeps the reviewed request when the
  original read stalls or returns too late; a bounded timeout permits a
  deliberate retry with the original key. Expo Chromium validates enlarged
  phone layout and that no late success bypasses the review.
- Anonymous waiting-room calls clear on page exit or restore, and fresh
  authorization is checked before new display data. Simulated lifecycle
  Chromium checks at enlarged phone widths verify no old calls, no polling
  while away and no horizontal overflow; physical display remains open.

### Resource layout, locality recovery and past appointment status
- Inventory editor retains at least 120 px for the tested resource input
  and at least 44 px for the tested action. Chromium checks span 320 px
  at 200% text, 390 px at 150%, and 1280 px at 150%; geometry is tested
  without hiding horizontal overflow.
- Failed locality refresh hides old results and leaves the selected search
  and intentional recheck available. Clearing keeps keyboard context.
  320/390 px at 150% and reduced motion; no booking writes or device
  location request.
- Mobile past appointment status is a local filter combined with exact
  reference; deliberate reset does not fetch and upcoming visits do not
  disappear. Expo browser coverage does not replace physical testing.

### Closure and move receipts, mobile notification preference recovery
- Staff closure retry: bounded request, valid unique local dates, clear
  stale rows after an unverified write and no automatic replay. Keyboard
  focus recovery and no overflow at 320/200% and 390/150%.
- Customer self-reschedule: reject a mismatched replacement receipt and
  keep the reviewed options and consent until a deliberate same-key
  recheck. A late or malformed response never shows a new reference.
  Chromium covers 320/200%, 390/175%, and adjacent tablet/desktop.
- Push preference: timer and session/focus cancellation have mobile unit
  coverage. Expo Chromium at 320/390 confirms browser-only information,
  no permission request, enrollment or notification. Native hardware
  and provider delivery remain open.

### Application results, staff walk-in previews and mobile sign-in recovery

- Account: incomplete/repeated membership pages leave the form hidden.
  An explicit refresh returns keyboard focus to the verified pending
  application at 320/390 px and 150% text; existing 1280 px and PostgreSQL
  application handoff/receipt recovery also passed.
- Operations: changed working-window inputs discard stale reserve
  previews, timeout preserves inputs, and staff must explicitly preview
  again. Chromium verified 320/390 px, enlarged text, reduced motion,
  keyboard reachability and adjacency to the protected reserve workflow.
- Mobile Profile: OTP request/verification timeouts and unknown results
  provide a fresh-code path with no replay; late responses after leaving
  the tab do not sign the user in. Expo Chromium verified 320/390 px
  with 125% zoom, reduced motion and keyboard focus. No native device
  or real OTP delivery was tested.

### Booking date handoff, closed ticket history and My Token guidance

- Branch information keeps the displayed times in the branch timezone.
  The booking link labels the exact business calendar date on a
  cross-zone handoff and selects no time. Chromium checked 320, 390
  and 1280 px, enlarged text, reduced motion, focus and scroll width.
- Staff closed history offers a retry after 10 seconds, keeps keyboard focus
  on Refresh, and ignores late responses. New fixture checks covered
  320 px/200% and 390 px/150% text with reduced motion and intact targets.
- My Token at 320/390 px and 125% Expo web zoom separates walk-in
  status from a booked visit's reception instructions. Unverified
  history hides the appointment-specific guidance. No queue or booking
  write, physical phone test or live provider was involved.

### Manual offer refresh and narrow mobile date navigation

- Appointment Offers: after eight seconds the manual read times out
  without exposing stale actions. At 320/390 px with enlarged text and
  reduced motion, Refresh retains keyboard focus and allows an explicit
  read-only retry. Offer acceptance still requires separate review.
- Mobile Explore: the selected date is announced in its own row above
  Previous and Next, which can wrap with large type. At 320/390 px in
  Expo Chromium (29 px test text), keyboard navigation changes the date
  only, keeps the branch-selection workflow and sends no booking write.
- Staff reschedule proposal: 320/390/768 px with 150% text and reduced
  motion, verified ten-second timeout, heading focus on retry, ignoring
  a late prior result and no writes before fresh review and explicit Send.

### Discovery context, Home scroll and rolling rule validation

- Customer Discover: verified result count represents displayed businesses,
  not platform totals. Checked keyboard filter recovery, stable focus and
  no horizontal overflow at 320/390/768 px, with adjacent 1280 px search
  coverage. No selection or booking is made by reading the summary.
- Operations rolling rules: checked 320/390 px at 150% text and reduced
  motion. Invalid hours, breaks or weekdays focus the
  relevant field before a write. A stopped rule stays stopped when
  the corrected, separately submitted policy is saved.
- Mobile Home: wrapped cards replace the hidden horizontal scroller.
  Expo Chromium at 320/390 px with 25 px text and reduced motion checks
  page scrolling, touch targets, and Tab/Enter into the intended
  Explore result without choosing a time or writing.

### Public ticket live region and verified deadline context

- Hindi and Telugu ticket status at 320/390 px and 175% text: the
  live region contains state/instruction only, not static references
  or the Retry button; keyboard retry and language changes remain
  reachable. Chromium checked ARIA structure, not a physical screen reader.
- Test-only subscription dashboard: 320/390/1280 px checked an inclusive
  UTC cutoff derived only from the verified snapshot, including month
  rollover. Empty or unavailable data does not show a cutoff.
- Mobile Updates: 320/390 px Expo Chromium verified local time with offset
  and copy that differentiates latest expiry from all proposal expiries.
  Review navigation remains explicit and makes no writes.

### Archive and reserve review focus

- Account: 320/390 px, 150% text and reduced-motion keyboard fixtures
  retain confirmation focus during an archive and move it to a verified
  receipt only if the customer left focus there. At most one archive
  request is sent; uncertain state still requires a scoped read.
- Assigned counter: 320/390 px with enlarged text, reduced motion and
  keyboard checks verified focus on the token-specific reserve review
  after a read, then Tab to the reserve selection. Repeated lookup
  during loading does not trigger a call or another request.
- Mobile completed-visit rating: Expo Chromium at 320/390 px and 125%
  zoom with reduced motion verified the disclosure cannot be collapsed
  during a bounded save, one exact submission, and normal disclosure
  returning after confirmed or uncertain outcomes. It is not a native
  device or screen-reader result.

### Booking review return, service settings and mobile professionals

- Booking review: 320/390/768/1280 px browser checks preserve the draft
  and scroll only within the sheet, returning to the exact chosen slot
  when enabled and to a safe availability target when not. Enlarged
  text, reduced motion and explicit keyboard navigation were covered.
- Service mode save: focused pending control stays reachable at
  320/390 px with enlarged text and reduced motion; exact success
  yields a focusable receipt, while unknown outcome requires a read.
- Mobile professional filters: 320/390 px Expo Chromium at 125% zoom
  confirms wrapped cards, 44 px targets, far choice reachable by
  Tab/Enter and pressed-state semantics. A filter action sends no
  booking or time selection. Native runtime is still open.

### Business setup return, counter removal and mixed group receipts

- Business setup guidance retains progress and returns to the visibly
  focused current step, clear of sticky controls, at 320/390 px
  enlarged to 175% and 1280 px at 150% in Chromium. Returning changes
  no application, account, payment or subscription state.
- Counter Settings uses an inline confirmation at 320/390/1280 px.
  Keyboard starts on Keep, Escape returns to the trigger; before
  Confirm no request is sent. With an interrupted write, the previous
  view does not steal focus or allow replay before refresh.
- Mobile group receipts show distinct state counts while collapsed and
  use the same terminology as My Token after expansion. Expo Chromium
  covered 320/390 px at 125% zoom, reduced motion and keyboard, with
  no new GET or write. Native-device acceptance remains open.

### Professional preview, reception states and mobile sorting

- Public professional service preview: 320/390 px with enlarged text
  verified distinct labels, no right-edge clipping, scoped service data
  and unchanged keyboard booking handoff.
- Reception QR: 320/390 px with enlarged text and reduced motion
  verified associated descriptions for Checked in and Serving, exact
  explicit action payloads and matching records. Physical scanner
  and screen-reader acceptance remain open.
- Mobile Explore sorting: 320/390 px Expo Chromium with 29 px text
  and reduced motion verified keyboard/radio semantics, wrapping and
  reachability before detailed filters, with no booking writes.

### Clearing visit filters, public call announcements and dependent consent

- Discover and the booking sheet: at 320/390 px, 175% text and keyboard,
  clearing only one filter returns focus to a relevant input or the
  availability heading. Remaining filters survive and no time becomes
  selected automatically.
- Waiting-room display: Chromium verified a 36-ticket board at 320,
  390 and 1280 px, with enlarged text and reduced motion. The ARIA
  structure announces full new calls while unchanged or reordered
  polls do not replace those announcement entries. No physical
  screen-reader output is claimed.
- Mobile dependent editor: Expo Chromium at 320/390 px with enlargement
  and reduced motion verified name change and reversion require
  fresh consent, whitespace-only edits do not, and one exact payload
  follows only an explicit Add. No physical device or real personal data.

### Keyboard return from customer booking and mobile Explore filters

- Chromium web at 320/390/1280 px, 150% text and reduced motion:
  Escape returns to the exact business card button. Opening a different
  business starts with no selected time. No horizontal overflow or
  booking write was observed.
- Expo web Chromium at 320/390 px, enlarged button labels and reduced
  motion: clearing only the budget returns focus to its input, preserves
  the text and locality filters, and sends no write. The clear button
  was unobstructed and met the 44 px target. Physical checks remain open.

### Verified mobile cancellation and focus return

- My Token at 320/390 px, 125% zoom and reduced motion in Expo
  Chromium: after the verified cancellation removes the focused
  confirmation button, the status receives focus and remains visible.
  A customer who moved focus while waiting keeps that focus. No
  physical phone or assistive-technology output was verified.

### Public branch published-date retry

- At 320/390 px with 175% text and reduced motion, production Chromium
  retained focus in the named Published date preview region while a
  repeated read was pending and after recovery. The focus outline and
  retry control remained visible and unobstructed, with no horizontal
  overflow, full-profile refetch, or write.

### Staff equipment inventory pagination

- Chromium at 320 px/200% and 390 px/175% text with reduced motion:
  after 25 resources, the next-page control retained keyboard focus
  through a failed and pending read. Repeated Enter sent no duplicate
  read. When the final page arrived, focus landed on the first new
  resource without clipping the long label or covering controls.
  No write occurred; physical/device and assistive validation remain open.

### Mobile Updates sign-in recovery

- Expo Chromium at 320/390 px, 125% zoom and reduced motion: if an
  explicit proposal retry requires sign-in and removes Retry, focus
  moves to the visible sign-in-required status only if Retry still
  held it. Moving focus before the response preserves the new target.
  The recheck performs no mutation or continued proposal polling;
  physical-device testing remains open.

### My Bookings past-appointment refresh

- At 320/390 px and 175% text with reduced motion, a background history
  refresh kept keyboard focus on the paging control while it remained
  present. When the updated result no longer needed paging, focus
  returned to the past-appointments disclosure. Production Chromium
  fixtures performed no booking write.

### Reception QR pending actions

- Production Chromium at 320 px/200% and 390 px/175%, with reduced
  motion: the review identifies Confirmed as the state under review,
  and a pending arrival action retains keyboard focus and will not
  send a duplicate action. The verified result receives focus only
  when staff did not move elsewhere. The receipt controls did not
  overlap at either width. This used a synthetic pasted code, not a
  physical scan.

### Discover category recovery, Calendar date status, and mobile Profile

- Discover at 320/390 px, 175% text and reduced motion: Clear category
  appears only if dropping that filter reveals already verified matches.
  It restores focus to All, retains the business/service/date/finish
  filters, and makes no new catalog request or write.
- Staff Calendar at 320 px/200% and 390 px/175%: date buttons expose
  Loading, Unavailable, Not loaded and the loaded interval count as
  accessible descriptions. The focused date and capacity filter
  survive week/day actions. Chromium checked no overlap or writes;
  physical screen-reader output was not tested.
- Mobile Profile at 320/390 px in Expo Chromium: Escape from Keep or
  Confirm dismisses only the active device-session review and returns
  focus to the originating row. No revocation or additional list read
  occurs, including with enlarged text and reduced motion.

### Mobile Home appointment status

- Expo Chromium at 320/390 px with 125% zoom and reduced motion:
  Home distinguishes the verified appointment status from scheduled
  time. A failed read hides prior status and offers read-only retry;
  keyboard activation of View booking goes to My Token. Physical
  device testing remains open.

### Staff Reservations exact lookup versus board status

- Production Chromium at 320 px/200% and 390 px/175%: exact lookup
  names why the result stays read-only when the reservations board
  is unavailable or behind the lookup. A matching refreshed board
  restores eligible actions without sending a write. Keyboard focus
  and the long synthetic reference and label fit in the narrow panel.

### Business onboarding: returning to the current setup preview

- In Chromium at 320/390 px with 175% text and reduced motion,
  reopening the already-current step by keyboard moves focus to
  its named preview heading and scrolls it clear of the header.
  Open guidance remains open. Nothing is saved, submitted, published
  or paid; checkout stays unavailable.

### Paused assigned counters and empty mobile dates

- Production web Chromium at 320 px/200% and 390 px/175%:
  a paused assigned counter explains what happens to waiting tickets
  and new calls. Staff can still explicitly complete an active visit;
  another station is unaffected and reopening does not call a ticket.
- Expo Chromium at 320/390 px with 26 px text and reduced motion:
  a verified empty date is distinct from a read failure. Back to visit
  dates returns to the date controls without a read, a write, or changing
  the selected date. The next date selection is explicit. No native
  runtime or physical-device acceptance was established.

### Retry a failed Discover search in place

- Production web Chromium at 320/390 px with 175% text and reduced
  motion: the inline retry keeps service, locality, date and finish-by,
  ignores repeated activation while checking, and returns keyboard
  focus to results on success. It does not refresh private history
  or make a booking. Overbroad finish-by searches still ask for narrower
  filters instead of offering the identical search again.

### Staff calendar empty-state recovery and mobile waitlist options

- Production web Chromium at 320 px/200% and 390 px/175%: Calendar
  offers a next-date check for a verified empty date and a previous-page
  action for an empty later page. Both preserve the capacity filter
  and view; they move focus to the chosen date and send only scoped reads.
- Expo Chromium at 320/390 px with enlarged text and reduced motion:
  mobile Waitlist can explicitly reload a verified empty service list
  without leaving the panel. Existing entries stay visible; a newly
  returned service is not selected or joined automatically. No physical
  device acceptance was established.

### Web booking to waitlist after a verified empty date

- Production web Chromium at 320/390 px with 175% text and reduced
  motion: a signed-in customer can leave an empty, unfiltered booking
  date for the waitlist without making another read or writing anything.
  It focuses the waitlist heading, leaves service and date unselected,
  and explains that nothing is reserved. An unreadable date does not
  offer this empty-state action.

### Mobile My Token exact history search

- Expo Chromium at 320/390 px with 125% zoom and reduced motion:
  when a current, verified past-appointment reference is hidden only
  by the status filter, Search all statuses preserves the typed
  reference and reveals the result from already-loaded history. An
  unverified history read does not claim to know whether a match exists.
  This does not establish physical-device acceptance.

### Booking deadline review and counter roster refresh

- Production web Chromium at 320/390 px with 175% text and reduced
  motion: booking review clearly separates the selected, unbooked start
  from the estimate and optional deadline. Shortcuts keep the start
  and slot unchanged. Changing the deadline resets the required late
  finish acknowledgement. No booking was written.
- Production web Chromium at 320 px/200% and 390 px/175%: a manual
  counter refresh pauses edits and keeps keyboard focus on Refresh.
  Failure removes the old roster; a deliberate retry presents the
  current staff list. Duplicate activation during the read does not
  issue another request, and the retry does not assign anybody.

### Mobile saved businesses report timed-out availability

- Expo Chromium at 320/390 px with 125% zoom and reduced motion:
  a timed-out saved-business lookup cancels both reads, and a failed
  catalog read cancels its pending profile read. The focused retry is
  explicit and only opens the matching business after verification.
  No booking or saved-list change occurred. No physical-device test.

### Check an uncertain cancellation or a timed-out roster

- Production web Chromium at 320/390 px with 175% text and reduced
  motion: Check appointment status after an uncertain cancellation
  performs a read, leaves the visit unchanged until a verified response,
  and reports both still-confirmed and cancelled results without
  repeating the cancellation.
- Production web Chromium at 320 px/200% and 390 px/175%: a 10-second
  counter refresh timeout clears the old roster and releases the retry
  control. Late or failed reads do not restore edits; an explicit
  successful read restores the current roster without any write.

### Mobile Updates: sign-in handoff for appointment changes

- Expo Chromium at 320/390 px with 125% zoom and reduced motion:
  if the proposal read needs a new sign-in, Open Profile takes the
  customer to the existing sign-in controls. The app does not sign
  them out or make any booking change automatically. No notification
  delivery or native device behavior was tested.

### Empty public branch preview and removing listed hours

- Production web Chromium at 320/390 px, 175% text and reduced
  motion: a verified empty branch offers a same-branch recheck and
  a separate link to browse all appointments. Outage copy stays
  distinct; the scoped booking link only returns with a verified
  preview. No visit was selected or booked.
- Production web Chromium at 320 px/200% and 390 px/175%:
  removing the final listed opening hours requires an explicit
  acknowledgment of the public effect before Save is enabled.
  Editing the draft resets the acknowledgment. No save or publication
  was made during the tests.

### Mobile completed-visit rating read timeout

- Expo Chromium at 320/390 px, 125% zoom and reduced motion: a
  stalled rating check times out and aborts after 10 seconds, leaves
  keyboard focus on the read-only retry, and never displays a stale
  reply as a saved rating. A successful explicit retry restores the
  verified rating without saving anything. No native device test.

### Verified group cancellation and unavailable staff offer recovery

- Production web Chromium at 320/390 px with 175% text and reduced
  motion: group cancellation success appears only when a fresh saved
  receipt lists every visit as cancelled. After an uncertain response,
  the receipt check does not reissue the cancellation. A successful
  HTTP status with an unchanged receipt does not claim cancellation.
- Production web Chromium at 320 px/200% and 390 px/175%: staff can
  refresh the same date from an unavailable waitlist preview. Stale
  time and automatic-reoffer consent clear; an available replacement
  requires deliberate selection and review. No offer is sent.

### Mobile dependent-profile refresh

- Expo Chromium at 320/390 px with 125% zoom and reduced motion:
  Refresh profiles preserves an unsaved name, closes an outdated
  archive review, and hides archive/add actions until a successful
  read. Failed or pending reads are distinct from a verified empty
  list. Retry is explicit, with no archive or create write. No actual
  phone or native build was tested.

### Empty finish-by search and timed-out waitlist slot read

- Production web Chromium at 320/390 px with 175% text and reduced
  motion: a verified empty finish-by search offers a deliberate
  retry on the same date without the finish-by filter. Other search
  options remain; an outage still offers the regular retry.
- Production web Chromium at 320 px/200% and 390 px/175%: a staff
  waitlist slot read aborts at 10 seconds. It keeps the chosen date
  and focus on the retry, clears the old slot and consent, and
  ignores the old response. Rechecking never issues an offer.

### December 12: booking status and staff calendar, 15:00 IST

- **Customer web, My bookings:** An unconfirmed change labels the old appointment as the last verified booking. Close and check My bookings reads history once, not the reschedule or availability endpoints. The stale card cannot start another change while the check is pending. At 320 and 390 px with enlarged text, Chromium fixtures checked both a saved replacement and an unchanged original.
- **Business Workspace, Calendar:** When the capacity filter hides a compatible replacement on the loaded page, staff can reveal all loaded intervals without losing the selected appointment, changing date or layout, fetching again, or opening a proposal. When a different loaded page has none, the message describes just that page. Chromium fixtures covered 320 px at 200% and 390 px at 175%.
- **Mobile, Explore to My Token:** After an unconfirmed booking, Check My Token starts a fresh history read without sending another booking request. Empty or failed history does not confirm the original outcome; retry remains explicit and uses the original request. Expo Web Chromium checked 320 and 390 px with larger text and reduced motion. No native runtime or physical device was tested.
- **Appointment closure:** Disposable PostgreSQL confirmed closure preserves confirmed visits, group cancellation releases both visits once, and the slots cannot be offered until reopening. After reopening a waitlisted customer accepted one slot and another customer booked the other, without changing the adjacent confirmed visit.

### December 12: group review, branch inventory and mobile check-in, extra run

- **Customer web, group reschedule:** Review matches the selected member and replacement by IDs before showing time and personal finish-by risk. A mismatched or incomplete review cannot proceed, and selections remain available for an explicit recheck. Chromium fixtures at 320 and 390 px covered reordered review responses and required risk consent without submitting the change.
- **Business Workspace, branch inventory:** Refresh follows new cursors up to the pages staff had already loaded, keeps the selected branch if found, and verifies only that branch's resources. If the selected branch isn't in the refreshed pages, staff see what to do next. Chromium fixtures at 320 and 390 px checked changed cursors, exact branch scope, and no writes.
- **Mobile, My Token:** An unavailable appointment check-in code offers a separate read-only status refresh. Browser fixtures at 320 and 390 px verified that checked-in status removes the code controls without requesting another code. No device or scan was exercised.
- **Service mode:** Disposable PostgreSQL confirmed that appointment-only prevents opening that service's walk-in queue without invalidating an issued waitlist offer or pausing another service's walk-in queue. After consent, returning to hybrid preserved the confirmed booking, following offer and adjacent queue order.

### December 12: group receipt, queue recovery and waitlist offers, 15:30 IST

- **Customer web, group moves:** Confirmation requires a complete receipt matching the group, all replacement appointments, attendees and finish-by choices. An incomplete or stale response keeps the review locked to the original request; customers can explicitly check that request or read the saved receipt without sending it again. The 320/390 px Chromium checks cover both paths.
- **Staff web, queue sessions:** An accepted session change with an unavailable follow-up read is shown differently from an unconfirmed change. Both stop further session actions until staff explicitly fetch the current state; neither repeats the write. Narrow Chromium fixtures check the two outcomes and keyboard reachability.
- **Mobile, Updates:** If waitlist offers cannot be checked, the compact panel explains that and offers an explicit read-only refresh. Pending, verified empty and verified active states stay distinct. Narrow Expo Web fixtures check no acceptance or booking write; native behavior and real notification delivery remain unverified.
- **Walk-in equipment:** Disposable PostgreSQL verified that removing equipment excludes its reserve from dispatch but preserves the first and second waiting tickets and the confirmed appointment. Restoring the equipment restores that exact reserve; an explicit dispatch calls the first ticket only once across a retry.

### December 12: rating, reception and group draft continuity, 16:00 IST

- **Customer web, visit ratings:** A stalled check or save ends after 12 seconds. A lost save response must be checked with a fresh read; late responses cannot rewrite the verified state and checking does not replay the save.
- **Staff web, manual reception booking:** A verified withdrawal clears the selected interval and previous risk consent. If the time returns, staff must select it again; the finish-by input stays. Pending or unavailable inventory cannot confirm the reservation.
- **Mobile, group booking:** Customers can explicitly change who attends an already-added time without removing the appointment. Only the draft changes and any previous review is cleared. Expo Web fixtures exercised 320 and 390 px at enlarged text; native runtime was not tested.
- **Hybrid rolling schedules:** Disposable PostgreSQL verified a Kolkata appointment holiday retained its exact nonpublic walk-in reserve. Reopening while the rule was stopped did not generate times; resuming filled only the missing appointment intervals and left the existing booking unchanged.

### December 12: profile booking, staff invitations and Explore, 16:30 IST

- **Public business profile:** The primary booking action requires a verified business and date. Verified empty offers a scoped recheck; the fallback is labeled Browse other appointments and cannot be mistaken for a booking at this business. Pending availability has no booking action. The verified link opens booking without selecting a time or writing.
- **Business Workspace, invitations:** Switching between phone and email clears only the identity draft. Owners can see role boundaries before creating an invitation; invalid phone input sends no request. An invitation does not send an external message.
- **Mobile, Explore:** Clear business search only appears when the name or category search text hides verified results. Clearing it preserves the other filters and sort, makes no new request, and returns focus to Search. Expo Web checked 320 and 390 px at enlarged text and reduced motion; no physical device was tested.
- **Counter shift handoff:** Disposable PostgreSQL verified that changing to a relief operator during service preserves the exact in-progress visit and waiting order. The operator finishes that visit, calls the next ticket, and leaves the confirmed appointment unchanged.

### December 12: attendee lookup, rolling draft and active appointment, 17:00 IST

- **Customer web, booking attendee:** Saved profiles that cannot be verified or do not load within ten seconds offer an explicit read-only retry. A verified empty list differs from a failed read, and no dependent is selected or substituted automatically.
- **Business Workspace, Rolling schedules:** When a rule changes while it is being edited, the draft stays readable. Staff can explicitly replace it with the latest verified rule for the same professional and service, without saving or publishing anything. If the rule is no longer on the list, the old draft cannot be saved or reloaded.
- **Mobile, Home:** Verified history prioritizes a visit already in service, then a checked-in visit, then the earliest confirmed appointment. Failed and pending reads do not reveal a stale private visit. Expo Web checked the priority on narrow screens, not native runtime.
- **Branch travel:** Disposable PostgreSQL verified that reopening an equipped destination branch does not allow a previously reviewed group move if the required directed route remains disabled. Both originals stayed intact until the route was restored and the customer explicitly retried; replay returned the same replacement receipts.

### December 12: saved status, reopening review and mobile draft, extra run

- **Customer web, saved businesses:** The booking details toggle requires an acknowledgment matching the save or removal. An unclear result offers a read-only status check using the verified saved list, without resending the change.
- **Business Workspace, closures:** Selecting a date that is already closed explains why another closure is unavailable and offers an exact-date reopening review. Staff still confirm separately; cancel keeps the date and returns focus to the inline action.
- **Mobile, dependent profiles:** Archiving an existing profile no longer discards an unrelated unsaved Add draft. Permission applies only to the same draft name and clears when the name changes. The draft itself is never submitted by archive.
- **Shared equipment:** Disposable PostgreSQL verified that a cancellation during an equipment fault leaves the slot unavailable and the neighboring confirmed appointment unchanged. Resolving the fault restored only the original slot. An explicit booking retry produced one receipt and stable replay.

### December 12: booking filters, price removal and waitlist expiry, extra run

- **Customer web, booking filters:** Reactivating the chosen location, service, or professional leaves the selected time and finish-by draft intact. Choosing a different filter removes the previous time as before; no filter press books anything.
- **Business Workspace, listed prices:** Clearing the input no longer removes a public price on Enter. Staff can restore the old amount locally or explicitly remove the listing. A saved ₹0.00 remains a listed price, not an unlisted service.
- **Mobile, visit dates:** Choosing another date keeps the preferred branch, service, and professional but clears the previous time and its deadline or consent. Missing choices are explained without quietly widening the search.
- **Waitlist:** Disposable PostgreSQL confirmed an expired offer stays expired after reopening. A fresh offer can be made to the next eligible customer without creating an appointment until explicit acceptance or changing an existing visit.

### December 12: empty history, profile recovery and mobile move receipts, 17:30 IST

- **Customer web, My bookings:** Verified empty and past-only history offers a keyboard-accessible return to Discover without refreshing, dropping filters, or reopening a booking. An unavailable or pending history does not imply no bookings.
- **Staff web, Business Profile:** An unavailable or incomplete saved profile can be retried in place. Editing and publishing stay paused until the saved description, locality and hours are verified. Retrying reads only; it does not publish.
- **Mobile, My Token:** A replacement is confirmed only from a receipt matching the selected slot, attendee, deadline and new visit reference. An unverified outcome keeps the exact selection for deliberate same-request retry. Expo Web evidence does not establish native acceptance.
- **Finish-by proposals:** Disposable PostgreSQL verified that a late forecast after a staff overrun cannot move the original appointment without consent. After the forecast recovered, an explicit retry produced one matched replacement, with stable receipt replay.

### December 12: invitation lookup, disruption equipment and group review, extra run

- **Customer web, Account:** The invitation panel distinguishes unavailable or pending reads from a verified empty list. An explicit retry checks the authorized list and does not accept any invitation. Old choices are not actionable while checking.
- **Staff web, disruptions:** A verified branch with no active equipment explains why equipment actions are unavailable and lets staff check that branch again without losing the incident draft. When equipment appears, a staff member must select it deliberately.
- **Mobile, group booking:** A partial or mismatched availability preview cannot open group review or confirm booking. The original draft remains available for another explicit check. Verified in Expo Web, not an installed native build.
- **Queue transfer:** Disposable PostgreSQL verified that an occupied counter rejects a held-ticket transfer without changing either ticket. Clearing the destination permits the transfer while held; staff resume explicitly, and the original counter can call the next waiting ticket without changing the confirmed appointment.

### December 12: clear offer review and exact visit times, 18:00 IST

- **Customer web, appointment offers:** Opening an acceptance review puts focus on Go back, not on the booking action. Enter on Go back or Escape returns to the same offer; collapsing and reopening the list requires a fresh review. No booking is submitted by these actions. Chromium checked phone, tablet and desktop widths with enlarged text and reduced motion; adjacent decline and expiry behavior also passed.
- **Staff web, Calendar → Reception:** The selected interval shows service, professional, branch, business-local date and time with offset, and capacity type. Staff can distinguish same-time choices and change or clear the selection without booking. Chromium checked 320/390/768/1280 px with enlarged text and reduced motion, with separate adjacent checks for withdrawal and calendar interaction.
- **Mobile, My Token → reschedule proposals:** Current and proposed times and the response deadline show the named timezone and its UTC offset. Expo Chromium checked mixed timezones and explicit consent at 320/390 px, with separate repeated-daylight-saving-hour unit evidence. Installed native and physical checks remain open.
- **Group service continuity:** Disposable PostgreSQL confirmed that another group member can be checked in and served while one provider is delayed. The delayed member remains confirmed until the exact recovery cutoff and an explicit staff no-show decision; the independent member's status and receipt version stay separate.

### December 12: queue start guidance, waiting-room return and Profile continuity, 18:30 IST

- **Staff web, Queue Command:** A checked-in row explains why service cannot start, including a held call, earlier protected reservations, a future reserved time or unverified queue state. Refresh updates the affected rows without starting service; the explicit review before a write remains. Chromium covered 320/390/1280 px, enlarged text and reduced motion.
- **Public web, Waiting room:** A hidden tab stops polling and clears prior calls and announcements. Returning to the tab requires a fresh display read; an older response cannot repopulate calls. Chromium covered 320/390/768 px, enlarged text, reduced motion, and adjacent restore/announcement checks.
- **Mobile, Profile:** Leaving the tab clears private session details but keeps the same signed-in account's accepted-yet-unverified sign-out state. Returning requires an explicit read; the app does not repeat the sign-out. This is Expo Web coverage, not installed-device evidence.
- **Queue order:** Disposable PostgreSQL verified that cancelling a priority ticket restores the protected FIFO head without letting another ticket bypass it; the adjacent queue is unchanged.

### December 12: scoped booking discovery and rolling-rule review, 18:50 IST extra run

- **Customer web, public professional:** A bounded business preview with no matching times no longer implies the professional has been removed. An explicit recheck uses the same business and only restores the specific booking link after a matching time is confirmed. The separate Discover link is a general fallback; neither action books anything. Chromium checked 320/390/768 px with enlarged text, keyboard focus and reduced motion.
- **Staff web, Rolling schedule:** Resume review shows the saved hours and timezone, date window, break and buffer, walk-in interval and closure dates. If a refresh changes the rule under review, confirmation stays disabled until staff close it and review the new values. Chromium checked phones, tablet and desktop with enlarged text and reduced motion.
- **Mobile booking:** Clearing an inherited service search or budget keeps the selected branch, service and professional. It reloads times and clears the old selection and confirmation; no time is quietly selected. Expo Web checks covered 320/390 px and enlarged text; installed native behavior remains unverified.
- **Rolling schedules:** Disposable PostgreSQL verified that an equipped overnight rule in New York skips the ambiguous repeated autumn hour. Neighboring days retain the expected local times and distinct UTC offsets; stop and resume preserve both bookings and create no duplicates.

### December 12: exact resource and appointment handoffs, 19:00 IST

- **Staff web, Locations:** A branch card opens its own resource inventory with keyboard focus on Resources. Prior rows are cleared while the scoped read is pending. The archive explanation stays beside the branch, and opening resources performs no write. Verified at 320/390/1280 px with enlarged text and reduced motion.
- **Customer web, Account → Saved businesses:** A stalled removal can return to a read-only refresh without replaying the action. An acknowledged removal with a stalled list check is distinguished from an unconfirmed removal. Chromium checked both cases with enlarged text and keyboard focus.
- **Mobile, Home → My Token:** View booking focuses the verified visit displayed on Home, even when several appointments are active. Other appointments stay reachable and no action is submitted. Evidence is Expo Chromium, including narrow screens and adjacent deadline links; installed native checks remain open.
- **Waitlist during branch closure:** Disposable PostgreSQL verified that closing one branch does not silently replace an existing offer with another branch. Manager withdrawal and new issuance are explicit, as is customer acceptance. Reopening does not revive the withdrawn offer or alter the neighboring confirmed visit.

### December 12: waitlist receipts, QR action recovery and read-only visit history, extra run

- **Customer web, appointment waitlist:** Join and leave require a receipt matching the requested service and date and, for a leave, the exact entry and next version. An unverified result keeps the relevant draft and asks the customer to check the list; it does not announce success or repeat the write.
- **Staff web, Reception QR:** If a check-in or start action gives no answer, the panel stops waiting after 15 seconds and directs staff to the exact token in Reservations. The page does not repeat the write or treat a late response as a verified result.
- **Mobile, My Token:** Pending or failed history reads do not imply there are no active visits. An exact reference from the last loaded history can be revealed across status filters without a network write, and is marked as last loaded. This is Expo Chromium evidence, not installed native acceptance.
- **Group reschedule:** Disposable PostgreSQL confirmed that switching one service to walk-in-only can block the group move without changing either original visit. Switching back restores choices but moves nobody; an explicit retry moves both visits once.

### December 12: kiosk certainty, counter setup and applied dates, 19:17 IST extra run

- **Public web, Kiosk:** Missing or unusable availability is now unverified rather than paused. A read-only check can verify an explicit pause or reopen issuance after an explicit open response. Chromium checked keyboard focus and phone widths with enlarged text; physical kiosk and camera remain open.
- **Staff web, Service Counters:** Setup distinguishes missing active services, no eligible loaded staff, and all loaded staff already assigned. Managers get a next step they can use without owner-only access. Adjacent refresh and assignment reviews remain explicit.
- **Mobile, Explore:** A visit date can be applied by keyboard. Unapplied or invalid edits are distinct from the date currently used for results and do not alter existing scoped results. Expo Chromium covered enlarged 320/390 px; installed native behavior and the gated live API test were not exercised.
- **Counter priority:** Disposable PostgreSQL verified that pause and resume keep the reviewed priority and FIFO head without any automatic call. Explicit same-key dispatch calls once, then protects the original FIFO head. The neighboring confirmed appointment is unchanged.

### December 12: repeated local times, reservation progress and group review, 19:30 IST

- **Customer web, appointment chooser and review:** Repeated local clock times have distinct UTC offsets. The review shows the actual selected start and estimated finish, including a clock change between them. Chromium checked both repeated-slot choices at enlarged 320/390 px without booking.
- **Staff web, Reservations:** Staff can filter the loaded board by confirmed, checked in, in service or completed. The filter does not fetch records or change any booking. Exact reference lookup still works outside the loaded page and clearing it restores the filter. Chromium checked 320/390/1280 px and enlarged text.
- **Mobile, group booking:** An unanswered availability review stops waiting after 12 seconds and keeps the attendees and deadline. A deliberate retry makes a new read; the old response cannot open review or submit checkout. Expo Chromium checked 320/390 px with enlarged text; native device acceptance is open.
- **Reception late arrival:** Disposable PostgreSQL confirmed that after staff mark one provider's appointment as a no-show, a separate provider's late arrival can still check in and begin service under the same booking and token. Neither changes automatically at the grace cutoff.

### December 12: live Discover focus, disruption resolution and kiosk continuity, 19:35 IST extra run

- **Customer web, Discover:** If a live poll removes the result containing keyboard focus, focus returns to the results group and the next Tab reaches a surviving card. A poll that keeps the focused card does not move focus. Chromium checked both card actions at enlarged 320/390 px with reduced motion, without writing.
- **Staff web, disruptions:** The resolution review shows the exact affected subject and business-local start and end with offsets. It distinguishes lifting an appointment block from closing a record only. The safe default keeps the incident open, and dismissing returns to the originating action. Chromium checked 320/390/1280 px with enlarged text.
- **Mobile, waitlist offers:** An unanswered decline stops waiting after eight seconds and asks for a fresh read, without repeating the decline or accepting the offer. The late response does not repopulate old actions. Expo Chromium covered enlarged 320/390 px, not installed native behavior.
- **Kiosk handoff:** Disposable PostgreSQL verified that rotating the kiosk preserves existing tickets, the outstanding cooldown and FIFO order, and that reception can continue issuing manually. An explicit call changes the first ticket only and the confirmed appointment remains unchanged.

### December 12: cancellation certainty and exact reception lookup, 19:41 IST extra run

- **Customer web, My bookings:** A cancellation that does not reply within 12 seconds goes to an unverified state. The customer checks current status using a read-only request; a late response alone cannot change the displayed history or cause the cancellation to repeat. Both already-cancelled and still-confirmed outcomes were checked at enlarged phone widths.
- **Staff web, Reception → Reservations:** The receipt carries only the reviewed reference to a focused lookup in memory. Staff deliberately search for the exact booking; the reference does not go into the URL and the prior arrival action is not repeated. Chromium checked 320/390/1280 px and enlarged text.
- **Mobile, Profile → Dependents:** Add confirmation requires the exact consented name and a new valid identity. An unverified response permits a scoped list check without repeating the write. Expo Chromium checked enlarged 320/390 px, not installed native behavior.
- **Release acceptance:** The [Phase 1 status](phase-1-acceptance-status.md) separates current local evidence from the device, identity, media, performance and portable recovery prerequisites required to close release gates.
- **End of shift:** Disposable PostgreSQL verified that staff cannot close the walk-in lane with an active ticket. After completing it, staff can close the lane and still start a checked-in appointment for the same service, preserving the booking and token without reopening the lane.

### Group cancellation focus and mobile appointment QR retry (Dec 12)

| Surface | Locally verified result | Still open |
| --- | --- | --- |
| Customer web: private group receipt → cancellation review | At 320 px/200% and 390 px/175%, the review puts focus on Keep, and both Keep and Escape restore focus to the opener on the same receipt. With long synthetic labels, the two actions wrap without overlap and remain reachable. Adjacent group cancellation receipt handling is unchanged. The old production fixture failed the new focus assertion at both widths; the patched offline production build passed them and three adjacent cancellation/checkout cases. | Physical device, other engines and assistive technology. |
| Expo web: My Token → appointment QR after rate limiting | The current appointment's request button pauses for 30 seconds after a 429. Repeated key or pointer actions during the pause do not issue another request. Expiry never sends a request; a fresh action is required. Another appointment remains independent. Browser focus is recovered only if focus fell to the page body; the app does not steal it from another action. Fifteen Chromium QR recovery/lifecycle scenarios passed, including enlarged 320/390 px widths. | Installed-native lifecycle, physical camera, and actual server recovery interval. The local UI pause does not promise that the server will accept the next request. |

### December 12: mobile waitlist receipt checks

At 320 and 390 px with 25 px text and reduced motion, a join receipt
that reused an already-loaded entry ID and a cancel receipt that jumped
past the exact next revision stayed unconfirmed. The affected flow
required a deliberate scoped reload and did not repeat the write.
Ten Expo web Chromium recovery/pagination checks passed. Installed
native and physical-device acceptance remain open.

### December 12: public profile booking-link return focus

Following the business profile's contextual booking link opens the
matching booking sheet without auto-selecting a time. Direct arrivals
have no button to restore focus to when they close the sheet, so the
Discover heading provides a keyboard return point unless an existing
control already had focus. At 320 px/200% and 390 px/175%, real Chromium
on the local offline production build verified that Escape or Close
returns to that heading in the viewport, the next Tab reaches Refresh,
and no booking request is sent. The same checks failed on the previous
build because focus landed on the page body. The adjacent branch-profile
handoff also passed.

Separately, the ordinary 320 px Discover-card rapid reopen regression
still failed at the same second provider-time assertion on both the
baseline and candidate. The original card regained focus on the first
close in both builds. Rapid reopen remains unresolved; this comparison
does not establish the underlying cause.
