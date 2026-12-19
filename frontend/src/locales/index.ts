import en from './en.json';
import ko from './ko.json';
export const dictionaries = { en, ko };
export type Locale = keyof typeof dictionaries;
