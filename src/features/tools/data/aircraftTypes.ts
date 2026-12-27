/**
 * @file aircraftTypes.ts — 机型展示名小表（V4.19.0 U3，给 E 代码速查用）
 * @description
 *  与 backend/src/services/aircraftLookupService.ts 的 ICAO_TYPE_NAMES 同源（2026-12-27 快照，31 条）。
 *  「常见机型小表，非官方全集」——不引 ICAO Doc 8643 全量（许可不明）。
 *  字段：[ICAO 机型代码, 展示名]。
 */

/** [ICAO 机型代码, 展示名] */
export type AircraftTypeTuple = readonly [code: string, name: string];

/** 常见机型展示名（31 条，与后端 ICAO_TYPE_NAMES 同源） */
export const AIRCRAFT_TYPE_NAMES: readonly AircraftTypeTuple[] = [
  ['B738', '737-800'],
  ['B739', '737-900'],
  ['B38M', '737 MAX 8'],
  ['B39M', '737 MAX 9'],
  ['B744', '747-400'],
  ['B748', '747-8'],
  ['B752', '757-200'],
  ['B763', '767-300'],
  ['B772', '777-200'],
  ['B773', '777-300'],
  ['B77W', '777-300ER'],
  ['B788', '787-8'],
  ['B789', '787-9'],
  ['B78X', '787-10'],
  ['A319', 'A319'],
  ['A320', 'A320'],
  ['A321', 'A321'],
  ['A20N', 'A320neo'],
  ['A21N', 'A321neo'],
  ['A332', 'A330-200'],
  ['A333', 'A330-300'],
  ['A343', 'A340-300'],
  ['A359', 'A350-900'],
  ['A35K', 'A350-1000'],
  ['A388', 'A380-800'],
  ['E190', 'E190'],
  ['CRJ9', 'CRJ-900'],
  ['AT76', 'ATR 72-600'],
  ['DH8D', 'Dash 8 Q400'],
  ['C919', 'C919'],
  ['C909', 'ARJ21-700'],
];
