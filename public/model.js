// Product names, units and prices
export const products = [
  {"id": "carrots", "image": "carrots.jpg", "name": "Carrots", "units": "1kg", "pricePence": 99},
  {"id": "bananas", "image": "bananas.jpg", "name": "Bananas", "units": "500g", "pricePence": 129},
  {"id": "coconut", "image": "coconut.jpg", "name": "Coconut", "units": "1", "pricePence": 299},
  {"id": "apples", "image": "apples.jpg", "name": "Apples", "units": "1kg", "pricePence": 149},
  {"id": "cherries", "image": "cherries.jpg", "name": "Cherries", "units": "500g", "pricePence": 199},
  {"id": "tomatoes", "image": "tomatoes.jpg", "name": "Tomatoes", "units": "500g", "pricePence": 199},
  {"id": "potatoes", "image": "potatoes.jpg", "name": "Potatoes", "units": "1kg", "pricePence": 99},
  {"id": "beans", "image": "beans.jpg", "name": "Beans", "units": "1kg", "pricePence": 129}
];

export function calculateTotals(lines) {
  return lines.reduce((totals, line) => ({
    count: totals.count + line.quantity,
    totalPence: totals.totalPence + line.subtotalPence
  }), { count: 0, totalPence: 0 });
}

// Delivery addresses. eGrocer delivers in the UK only, so the country is fixed rather than entered.
// The checkout page and the server both use these rules, so a customer sees the same message either way.
export const deliveryCountry = 'United Kingdom';
export const titles = ['Mr', 'Mrs', 'Ms', 'Miss', 'Dr'];
export const addressFields = {
  title: { name: 'Title', maxLength: 10 },
  firstname: { name: 'First name', maxLength: 80, missing: 'Enter your first name.' },
  surname: { name: 'Surname', maxLength: 80, missing: 'Enter your surname.' },
  line1: { name: 'Address line 1', maxLength: 120, missing: 'Enter the first line of your address.' },
  line2: { name: 'Address line 2', maxLength: 120 },
  city: { name: 'Town or city', maxLength: 80, missing: 'Enter your town or city.' },
  postcode: { name: 'Postcode', maxLength: 10, missing: 'Enter your postcode.' }
};

// A UK postcode in capitals with one space before the last three characters, e.g. "sw1a1aa" becomes
// "SW1A 1AA". Returns null for anything that isn't shaped like a UK postcode.
export function ukPostcode(value) {
  const compact = value.replace(/\s+/g, '').toUpperCase();
  if (!/^(?:GIR0AA|[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2})$/.test(compact)) return null;
  return compact.slice(0, -3) + ' ' + compact.slice(-3);
}

// Checks every field and returns the cleaned address, plus one error per field that needs fixing.
export function validateAddress(input) {
  const address = {};
  const errors = [];
  for (const [field, { name, maxLength, missing }] of Object.entries(addressFields)) {
    const raw = input[field];
    let value = typeof raw === 'string' ? raw.trim() : '';
    let message;
    if (!value && missing) message = missing;
    else if (value.length > maxLength) message = name + ' must be ' + maxLength + ' characters or fewer.';
    else if (field === 'title' && value && !titles.includes(value)) message = 'Choose a title from the list.';
    else if (field === 'postcode') {
      const postcode = ukPostcode(value);
      if (postcode) value = postcode;
      else message = 'Enter a full UK postcode, such as SW1A 1AA.';
    }
    if (message) errors.push({ field, message });
    address[field] = value;
  }
  address.country = deliveryCountry;
  return { address, errors };
}
