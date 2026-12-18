# Local Bible data

The compressed lookup contains the [Russian Synodal Bible](https://ebible.org/bible/details.php?id=russyn) and material from the [World English Bible Classic](https://ebible.org/bible/details.php?id=eng-web), both listed as public domain by eBible.org. The English material is an internal search aid. It is limited to shared books and aligned to the Russian text. It does not represent NASB 1995 or ESV text.

To reproduce the index, extract the verse-per-line text files from [russyn](https://ebible.org/Scriptures/russyn_vpl.zip) and [eng-web](https://ebible.org/Scriptures/eng-web_vpl.zip) into one local directory. Copy the SIL [English](https://github.com/sillsdev/libpalaso/blob/master/SIL.Scripture/Resources/eng.vrs.txt) and [Russian Protestant](https://github.com/sillsdev/libpalaso/blob/master/SIL.Scripture/Resources/rsc.vrs.txt) versions there as eng.vrs and rsc.vrs. The MIT license is included in SIL-LICENSE.txt. Run `python3 scripts/index-bible.py DIRECTORY`. The generator pins all four input checksums. When a single unambiguous alignment cannot be found, ordinary interpretation is safer.

## Additional editions and vocabulary, December 14, 2026

The owner confirmed permission to use the selected editions for church services. The Spanish text stays in the private installation folder, outside the Git tree tracked for releases, Docker build context, images and portable archives. Obtain authorization before transferring or using it elsewhere. Reina-Valera 1960® © 1960 Sociedades Bíblicas en América Latina. © renovado 1988 Sociedades Bíblicas Unidas. Utilizado con permiso. See [ABS rights and permissions](https://www.americanbible.org/rights-and-permissions/).

The local Spanish source is a [third-party RVR60 transcription](https://github.com/d32-ux/RV1960-JSON/tree/23388584109b9d75b271e54525d3c57b07d27d82). It has 31,102 entries. Its text has not been compared exhaustively against the church copy. The [GetBible catalog](https://api.getbible.net/v2/translations.json) lists the Ukrainian Ohienko module 3.1 as public domain with Orthodox versification. The index contains 31,048 entries after removal of stress marks. The English search text uses English numbering for Spanish and the existing Russian alignment for Ukrainian. Where a chapter ends on different verse numbers or a target verse is missing, skip exact substitution. This precaution cannot detect every numbering difference.

To reproduce the data on an authorized host, place the pinned Spanish repository archive as `rvr.zip` and [Ohienko module](https://api.getbible.net/v2/ukrogienko.json) as `uk.json` in a private directory. Run `python3 scripts/index-targets.py DIRECTORY`. The resulting `.local/bibles/rvr60.json.gz` is read-only inside the API and worker. Review source changes before changing a pin.

The Spanish and Ukrainian starter entries are original translations of the existing 256 English glossary entries plus book titles. The [Spanish Baptist statement of faith](https://bfm.sbc.net/fe-y-mensaje-bautistas/), [Coalición por el Evangelio](https://www.coalicionporelevangelio.org/catecismo-de-la-nueva-ciudad/que-significan-justificacion-y-santificacion/) and [Ukrainian Baptist statement of faith](https://www.baptyst.com/statement-of-faith/) informed usage. Entries start unreviewed. The congregation should check the chosen terms.

## Optional English matching texts

Use only materials authorized for this installation. Store each edition as a separate UTF-8 JSON file in `.local/bibles/english/`. The following is synthetic test data.

```json
{"name":"Fixture English","verses":{"JOH 3:16":"A small silver compass points north across the synthetic valley."}}
```

Use the first column of [books.json](../contracts/books.json) and English chapter and verse numbering. Each key must exist in the built-in English index. Each value is a single nonempty verse of up to 1,500 characters. Use a unique label that matches the selection exactly. WEB is reserved. Partial files are supported. If an edition fails validation the entire file is skipped. Check the installed list under Service details after the next authorized API and worker restart. Keep these texts outside packages and transfer them privately only when authorized. No version label triggers a download. An index is trusted to have correct verse numbering and wording. Verify alignment before use.
