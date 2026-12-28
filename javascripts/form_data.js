// Reads and writes form fields. Loaded before content_script.js; DOM logic only.
//
// Saved format: { fieldKey: value }, where fieldKey is the element's id, else its name.
//   radio group            value of the checked radio
//   checkbox               'true' or 'false'
//   select-multiple        array of the selected values
//   several fields per key array with one entry per field in DOM order, null = nothing to restore
//   anything else          string

var EXCLUDED_TYPES = ['hidden', 'submit', 'image', 'button', 'reset', 'file'];

var MAX_RANDOM_LENGTH = 10000;

var LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
var DIGITS = '0123456789';
var RANDOM_POOLS = {
    randomNumber: DIGITS,
    randomAlpha: LETTERS,
    randomAlphanumeric: LETTERS + DIGITS,
};

function getFieldKey(field) {
    return field.id || field.name;
}

function getFields(root) {
    return Array.from(root.querySelectorAll('input, select, textarea')).filter(function (field) {
        return getFieldKey(field) && !EXCLUDED_TYPES.includes(field.type);
    });
}

// Map of field key -> fields with that key, in DOM order
function groupByKey(fields) {
    var groups = new Map();

    fields.forEach(function (field) {
        var key = getFieldKey(field);
        groups.set(key, (groups.get(key) || []).concat(field));
    });

    return groups;
}

function isCheckable(field) {
    return field.type === 'radio' || field.type === 'checkbox';
}

// Radios with the same name in different forms are separate groups with a choice each
function isOneRadioGroup(fields) {
    return fields.every(function (field) {
        return field.type === 'radio' && field.form === fields[0].form;
    });
}

// Returns null when there is nothing worth saving
function readField(field) {
    switch (field.type) {
        case 'checkbox':
            return field.checked ? 'true' : 'false';

        case 'radio':
            return field.checked && field.value ? field.value : null;

        case 'select-multiple':
            var selected = Array.from(field.selectedOptions, function (option) { return option.value; });
            return selected.length ? selected : null;

        default:
            return field.value || null;
    }
}

function serializeForm(root) {
    var data = Object.create(null);

    groupByKey(getFields(root)).forEach(function (fields, key) {
        // ASP.NET bookkeeping such as __VIEWSTATE
        if (key.startsWith('__') && !fields.every(isCheckable)) {
            return;
        }

        var values = fields.map(readField);
        var saved = values.filter(function (value) { return value !== null; });

        if (saved.length) {
            data[key] = fields.length === 1 || isOneRadioGroup(fields) ? saved[0] : values;
        }
    });

    return data;
}

function dispatch(field, eventNames) {
    eventNames.forEach(function (name) {
        field.dispatchEvent(new Event(name, { bubbles: true }));
    });
}

// Setting .checked fires no events, so click like a user would
function setChecked(field, checked) {
    if (field.checked !== checked) {
        field.click();
    }
}

function writeField(field, value) {
    // The page may have had more fields with this key when the set was saved
    if (Array.isArray(value) && field.type !== 'select-multiple') {
        value = value[0];
    }

    if (value === null || value === undefined) {
        return;
    }

    switch (field.type) {
        case 'radio':
            if (field.value === String(value)) {
                setChecked(field, true);
            }
            break;

        case 'checkbox':
            value = String(value);
            setChecked(field, value === 'true' || (value !== 'false' && value === field.value));
            break;

        case 'select-one':
            var optionValue = String(value);
            if (Array.from(field.options).some(function (option) { return option.value === optionValue; })) {
                field.value = optionValue;
                dispatch(field, ['input', 'change', 'blur']);
            }
            break;

        case 'select-multiple':
            var selected = [].concat(value).map(String);
            Array.from(field.options).forEach(function (option) {
                option.selected = selected.includes(option.value);
            });
            dispatch(field, ['input', 'change', 'blur']);
            break;

        default:
            field.value = value;
            dispatch(field, ['input', 'change', 'blur']);
    }
}

function fillFields(root, data) {
    var fields = getFields(root);
    var groups = groupByKey(fields);

    // DOM order, because filling one field (country) may set up a later one (state)
    fields.forEach(function (field) {
        var key = getFieldKey(field);

        if (!Object.hasOwn(data, key) || field.readOnly || field.matches(':disabled')) {
            return;
        }

        var value = data[key];
        var group = groups.get(key);

        // Sets saved by old versions hold one plain string for the whole group
        if (group.length > 1 && Array.isArray(value)) {
            value = value[group.indexOf(field)];
        }

        try {
            writeField(field, value);
        } catch (e) {
            console.warn('Web Form Filler: could not fill "' + key + '": ' + e.message);
        }
    });
}

function randomString(pool, minLength, maxLength) {
    var min = Math.min(minLength, maxLength, MAX_RANDOM_LENGTH);
    var max = Math.min(Math.max(minLength, maxLength), MAX_RANDOM_LENGTH);
    var length = min + Math.floor(Math.random() * (max - min + 1));
    var result = '';

    for (var i = 0; i < length; i++) {
        result += pool.charAt(Math.floor(Math.random() * pool.length));
    }

    return result;
}

// Expands {randomNumber:min[:max]} and friends. Anything else in braces is the user's own text.
function replaceParameters(value) {
    if (Array.isArray(value)) {
        return value.map(replaceParameters);
    }

    if (typeof value !== 'string') {
        return value;
    }

    return value.replace(
        /\{(randomNumber|randomAlpha|randomAlphanumeric):(\d+)(?::(\d+))?\}/g,
        function (_token, name, min, max) {
            return randomString(RANDOM_POOLS[name], Number(min), Number(max === undefined ? min : max));
        }
    );
}

if (typeof module !== 'undefined') module.exports = { serializeForm, fillFields, replaceParameters, randomString, MAX_RANDOM_LENGTH };
