/**
 * Phone number -> IANA time zone, for the calling-hours check.
 *
 * Coverage:
 *   - NANP (+1) US area codes (states, DC, territories, overlays) and
 *     Canadian area codes.
 *   - A short list of single-zone countries by country calling code.
 * Anything else resolves to null, and the calling-hours check then treats the
 * zone as unknown (blocked by default).
 *
 * Area codes that straddle a zone line return ALL their zones. The calling
 * hours check requires the current time to be inside the window in every
 * candidate zone, so a straddling code is never called early or late on its
 * minority side. Pass the lead's own zone (e.g. a Twenty person field) to
 * avoid that conservatism.
 *
 * DST always comes from the IANA zone through `Intl`, never from a table.
 * Sources: NANPA area-code assignments, cross-checked against state and
 * provincial time-zone boundaries.
 */

import type { E164 } from '../domain/types.js';

const US_ZONES: Array<[string, string]> = [
  [
    'America/New_York',
    [
      // CT, DE, DC, FL (peninsula), GA, ME, MD, MA, NH, NJ, NY, NC, OH, PA, RI, SC, VT, VA, WV
      '203 475 860 959', '302', '202 771',
      '239 305 321 324 352 386 407 561 645 656 689 727 728 754 772 786 813 863 904 941 954',
      '229 404 470 478 678 706 762 770 912 943', '207', '227 240 301 410 443 667',
      '339 351 413 508 617 774 781 857 978', '603',
      '201 551 609 640 732 848 856 862 908 973',
      '212 315 329 332 347 363 516 518 585 607 624 631 646 680 716 718 838 845 914 917 929 934',
      '252 336 472 704 743 828 910 919 980 984',
      '216 220 234 283 326 330 380 419 436 440 513 567 614 740 937',
      '215 223 267 272 412 445 484 570 582 610 717 724 814 835 878', '401',
      '803 821 839 843 854 864', '802', '276 434 540 571 686 703 757 804 826 948', '304 681',
      // KY (east), TN (east)
      '502 606 859', '423 865',
    ].join(' '),
  ],
  ['America/Detroit', '231 248 269 313 517 586 616 679 734 810 906 947 989'],
  ['America/Indiana/Indianapolis', '260 317 463 574 765 812 930'],
  [
    'America/Chicago',
    [
      // AL, AR, IL, IA, KS, LA, MN, MS, MO, NE, ND, OK, SD, TX, WI
      '205 251 256 334 483 659 938', '327 479 501 870',
      '217 224 309 312 331 447 464 618 630 708 730 773 779 815 847 861 872',
      '319 515 563 641 712', '316 620 785 913', '225 318 337 457 504 985',
      '218 320 507 612 651 763 924 952', '228 601 662 769',
      '235 314 417 557 573 636 660 816 975', '308 402 531', '701', '405 539 572 580 918', '605',
      '210 214 254 281 325 346 361 409 430 432 469 512 682 713 726 737 806 817 830 832 903 936 940 945 956 972 979',
      '262 274 353 414 534 608 715 920',
      // FL panhandle, IN (northwest), KY (west), TN (middle + west)
      '448 850', '219', '270 364', '615 629 731 901 931',
    ].join(' '),
  ],
  ['America/Denver', '303 719 720 748 970 983 406 505 575 385 435 801 307 915'],
  ['America/Boise', '208 986'],
  ['America/Phoenix', '480 520 602 623 928'],
  [
    'America/Los_Angeles',
    [
      '209 213 279 310 323 341 350 369 408 415 424 442 510 530 559 562 619 626 628 650 657 661 669',
      '707 714 738 747 760 764 805 818 820 831 840 858 909 916 925 949 951',
      '702 725 775', '458 503 541 971', '206 253 360 425 509 564',
    ].join(' '),
  ],
  ['America/Anchorage', '907'],
  ['Pacific/Honolulu', '808'],
  ['America/Puerto_Rico', '787 939 340'],
  ['Pacific/Guam', '671 670'],
  ['Pacific/Pago_Pago', '684'],
];

const CANADA_ZONES: Array<[string, string]> = [
  ['America/Toronto', '226 249 289 343 365 416 437 519 548 613 647 683 705 742 753 807 905'],
  ['America/Toronto', '263 354 367 418 438 450 468 514 579 581 819 873'],
  ['America/Halifax', '782 902'],
  ['America/Moncton', '428 506'],
  ['America/St_Johns', '709 879'],
  ['America/Winnipeg', '204 431 584'],
  ['America/Regina', '306 474 639'],
  ['America/Edmonton', '368 403 587 780 825'],
  ['America/Vancouver', '236 250 257 604 672 778'],
  ['America/Edmonton', '867'],
];

/**
 * Area codes that span more than one zone: every zone the code is used in.
 * The first entry is the majority zone (what `timeZoneForNumber` returns).
 */
const MULTI_ZONE: Record<string, string[]> = {
  '219': ['America/Chicago', 'America/Indiana/Indianapolis'],
  '574': ['America/Indiana/Indianapolis', 'America/Chicago'],
  '812': ['America/Indiana/Indianapolis', 'America/Chicago'],
  '930': ['America/Indiana/Indianapolis', 'America/Chicago'],
  '270': ['America/Chicago', 'America/New_York'],
  '364': ['America/Chicago', 'America/New_York'],
  '606': ['America/New_York', 'America/Chicago'],
  '423': ['America/New_York', 'America/Chicago'],
  '931': ['America/Chicago', 'America/New_York'],
  '850': ['America/Chicago', 'America/New_York'],
  '448': ['America/Chicago', 'America/New_York'],
  '906': ['America/Detroit', 'America/Menominee'],
  '308': ['America/Chicago', 'America/Denver'],
  '605': ['America/Chicago', 'America/Denver'],
  '701': ['America/Chicago', 'America/Denver'],
  '620': ['America/Chicago', 'America/Denver'],
  '785': ['America/Chicago', 'America/Denver'],
  '432': ['America/Chicago', 'America/Denver'],
  '208': ['America/Boise', 'America/Los_Angeles'],
  '986': ['America/Boise', 'America/Los_Angeles'],
  '541': ['America/Los_Angeles', 'America/Boise'],
  '458': ['America/Los_Angeles', 'America/Boise'],
  '928': ['America/Phoenix', 'America/Denver'],
  '907': ['America/Anchorage', 'America/Adak'],
  '807': ['America/Toronto', 'America/Winnipeg'],
  '250': ['America/Vancouver', 'America/Edmonton'],
  '867': ['America/Edmonton', 'America/Whitehorse', 'America/Iqaluit', 'America/Winnipeg'],
};

/** Countries (by calling code) that use a single time zone. */
const SINGLE_ZONE_COUNTRIES: Record<string, string> = {
  '44': 'Europe/London',
  '353': 'Europe/Dublin',
  '33': 'Europe/Paris',
  '49': 'Europe/Berlin',
  '39': 'Europe/Rome',
  '31': 'Europe/Amsterdam',
  '32': 'Europe/Brussels',
  '41': 'Europe/Zurich',
  '43': 'Europe/Vienna',
  '45': 'Europe/Copenhagen',
  '46': 'Europe/Stockholm',
  '47': 'Europe/Oslo',
  '48': 'Europe/Warsaw',
  '358': 'Europe/Helsinki',
  '65': 'Asia/Singapore',
  '852': 'Asia/Hong_Kong',
  '81': 'Asia/Tokyo',
  '82': 'Asia/Seoul',
  '91': 'Asia/Kolkata',
  '972': 'Asia/Jerusalem',
  '27': 'Africa/Johannesburg',
};

const AREA_CODE_ZONE = new Map<string, string>();
for (const [tz, codes] of [...US_ZONES, ...CANADA_ZONES]) {
  for (const code of codes.split(/\s+/)) if (code) AREA_CODE_ZONE.set(code, tz);
}

/** The NANP area code of an E.164 number, or null. */
export function nanpAreaCode(number: E164): string | null {
  const m = /^\+1([2-9]\d{2})[2-9]\d{6}$/.exec(number);
  return m ? m[1] : null;
}

/** Every zone the number may be in (majority first). Empty when unknown. */
export function candidateTimeZones(number: E164): string[] {
  const areaCode = nanpAreaCode(number);
  if (areaCode) {
    if (MULTI_ZONE[areaCode]) return [...MULTI_ZONE[areaCode]];
    const tz = AREA_CODE_ZONE.get(areaCode);
    return tz ? [tz] : [];
  }
  if (number.startsWith('+1')) return [];
  const digits = number.replace(/^\+/, '');
  for (const len of [3, 2]) {
    const tz = SINGLE_ZONE_COUNTRIES[digits.slice(0, len)];
    if (tz) return [tz];
  }
  return [];
}

/** True when the area code spans more than one zone. */
export function isMultiZoneNumber(number: E164): boolean {
  return candidateTimeZones(number).length > 1;
}
