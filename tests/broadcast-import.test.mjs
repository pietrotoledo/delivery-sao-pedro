import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const context = { exports: {}, TextDecoder };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../lib/broadcast-text.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, context);
const { normalizePhone, parseContactFile, parseContactList, contactsToText } = context.exports;
const plain = value => JSON.parse(JSON.stringify(value));

test('celular sem o 9 da frente vira o mesmo número com 9', () => {
  assert.equal(normalizePhone('(83) 9876-5432'), '5583998765432');
  assert.equal(normalizePhone('83 99876-5432'), '5583998765432');
  assert.equal(normalizePhone('(83) 3222-1100'), '558332221100'); // fixo continua igual
});

test('lê o CSV do Google Contatos, prefere o celular e junta repetidos', () => {
  const csv = [
    'First Name,Middle Name,Last Name,Phone 1 - Label,Phone 1 - Value,Phone 2 - Label,Phone 2 - Value',
    'Maria,,Silva,Home,(83) 3222-1100 ::: +55 83 99876-5432,,',
    '"Souza, João",,,Mobile,83 98888-7777,,',
    'Ana,,,Mobile,(83) 9876-5432,,', // mesmo celular da Maria, sem o 9
    'Sem Telefone,,,,,,',
  ].join('\n');
  const result = plain(parseContactFile(csv, 'contacts.csv'));
  assert.deepEqual(result.contacts, [{ phone: '5583998765432', name: 'Maria' }, { phone: '5583988887777', name: 'Souza' }]);
  assert.equal(result.duplicates, 1);
  assert.equal(result.invalid.length, 1);
});

test('lê planilha do Excel em português com ponto e vírgula', () => {
  const csv = '﻿Nome;Celular;Cidade\nJosé Lima;83999990001;João Pessoa\nCarla;(83) 99999-0002;Cabedelo\n';
  const result = plain(parseContactFile(csv, 'lista.csv'));
  assert.deepEqual(result.contacts.map(c => c.phone), ['5583999990001', '5583999990002']);
  assert.equal(result.contacts[0].name, 'José');
});

test('lê CSV sem cabeçalho e cartões .vcf do celular', () => {
  assert.equal(parseContactFile('Pedro, 83 99999-0003\n83999990004\n', 'x.csv').contacts.length, 2);
  const vcf = 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Lucas Andrade\r\nTEL;TYPE=CELL:+55 83 99999-0005\r\nEND:VCARD\r\nBEGIN:VCARD\r\nN:Costa;Bia;;;\r\nitem1.TEL:83999990006\r\nEND:VCARD\r\n';
  assert.deepEqual(plain(parseContactFile(vcf, 'contatos.vcf').contacts), [{ phone: '5583999990005', name: 'Lucas' }, { phone: '5583999990006', name: 'Bia' }]);
});

test('o texto que vai ao servidor volta igual pela leitura de lista colada', () => {
  const contacts = [{ phone: '5583999990007', name: 'Rita' }, { phone: '5583999990008', name: '' }];
  assert.deepEqual(plain(parseContactList(contactsToText(contacts)).contacts), contacts);
});
