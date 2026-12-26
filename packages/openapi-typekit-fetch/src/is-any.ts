/** `true` for `any`, so a type can leave `any` as it is: open, rather than recursing into it or closing it. */
export type IsAny<T> = 0 extends 1 & T ? true : false;
