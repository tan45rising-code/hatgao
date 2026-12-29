/**
 * The 3-digit number a courier asks for at the counter: the end of our order
 * number, so "HG-7478" is "478". Wolt asks for 3 digits.
 */
export const courierCode = (orderNumber: string) => orderNumber.slice(-3);
