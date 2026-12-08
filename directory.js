const search = document.querySelector('#query');
const typeSelect = document.querySelector('#file-type');
const count = document.querySelector('#result-count');
const empty = document.querySelector('#empty');
const reset = document.querySelector('#reset');

function normalize(value) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const files = [...document.querySelectorAll('.file')].map(element => ({
  element,
  type: element.dataset.type,
  terms: normalize(element.textContent + ' ' + (element.dataset.keywords || ''))
}));

const fileTypes = [...new Set(files.map(file => file.type))].sort();
for (const type of fileTypes) {
  typeSelect.add(new Option(type.toUpperCase(), type));
}

function fileCount(total) {
  return `${total} ${total === 1 ? 'file' : 'files'}`;
}

function updateResults() {
  const query = normalize(search.value);
  const tokens = query ? query.split(/\s+/) : [];
  let visible = 0;

  for (const file of files) {
    const matches = (!typeSelect.value || file.type === typeSelect.value)
      && tokens.every(token => file.terms.includes(token));

    file.element.hidden = !matches;
    if (matches) visible++;
  }

  count.textContent = visible === files.length
    ? fileCount(visible)
    : `${visible} of ${fileCount(files.length)}`;
  empty.hidden = visible > 0;
  reset.hidden = !search.value && !typeSelect.value;
}

search.addEventListener('input', updateResults);
typeSelect.addEventListener('change', updateResults);
reset.addEventListener('click', () => {
  search.value = '';
  typeSelect.value = '';
  updateResults();
  search.focus();
});

updateResults();
document.querySelector('#filters').hidden = false;
