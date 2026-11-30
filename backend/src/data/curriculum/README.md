# MyToolbox Curriculum Knowledge Base

MyToolbox is designed as a multi-subject, multi-level curriculum engine. It does **not** treat Biology as the curriculum for every teacher.

## Source hierarchy

1. Imported official Zambia Ministry of Education / Curriculum Development Centre syllabus or Teaching Module.
2. A clearly labelled local teacher-supplied index, where applicable.
3. No local source: DeepSeek may write a useful lesson/scheme, but the system must not claim that generated topic codes, page numbers, textbook titles or references are official CDC material.

## Pack format

Use `CURRICULUM_PACK_TEMPLATE.json` as the structure for adding a verified subject/grade/term pack.

Each pack is discovered recursively under this directory. Recommended future layout:

```text
curriculum/
  cbc/
    primary/
      mathematics/
      english/
    secondary/
      form1/
        mathematics/
        biology/
        chemistry/
  obc/
    ...
```

The loader currently accepts JSON packs anywhere below this directory, so deployment can add packs without changing generator code.

## Verification status

- `VERIFIED_LOCAL_PACK_MATCH` = a local curriculum row matched the selected subject, grade/form, term and topic/subtopic.
- `LOCAL_PACK_NO_TOPIC_MATCH` = a local pack exists, but the requested topic did not match.
- `SOURCE_NOT_FOUND` = no local curriculum pack exists for that selection.
- `OBC_MODE` = legacy syllabus mode selected.

The subject catalog is a selection catalog based on the Zambia Ministry of Education Directorate of Curriculum Development listing. A catalog entry is **not** treated as a verified local syllabus until its source pack is imported.

Official catalog:
https://www.edu.gov.zm/?page_id=1142


## Official subject registry
The `registry/official_secondary_syllabus_registry.json` registers the Ministry DCD syllabus source for the secondary subjects listed on the official Directorate page. This does not claim detailed topic-level verification until a local indexed pack with rows is imported.

## Automatic official-source lookup (no teacher upload required)

CBC lesson generation now performs an on-demand official-source lookup:

1. Query the CDC Digital Library for the selected grade/form, subject and term.
2. Read the matching official resource PDF and extract concepts, topics, sub-topics, competences, expected standards, resources and teaching guidance.
3. If the CDC resource cannot confirm the selected topic/sub-topic, check the Ministry of Education Directorate of Curriculum Development finalized-syllabus pages and registered direct syllabus PDFs.
4. Pass the retrieved source evidence, URL and document metadata into the lesson-generation prompt.
5. Cache fetched source text for 24 hours to reduce repeated downloads. A new lookup is made after cache expiry.

Teachers do not need to upload or import official syllabus documents. Local source packs remain a fallback and are labelled separately when the live official source does not independently confirm the selection.

### Match rules

- A CDC teaching module is the preferred source for exact grade/form and term alignment.
- A Ministry finalized syllabus may confirm the topic for the grade/form, but a general Form 1–4 syllabus does not prove that a topic belongs to a particular school term. The generated lesson response therefore reports `termVerified: false` when only that general syllabus supports the topic.
- If the teacher supplies a sub-topic, the exact sub-topic must also be present in official source evidence; a match on the parent topic alone is not enough.
- A resource listing/card is not itself a verified topic match. The actual PDF text must contain the selected topic or sub-topic.
- If no official source can be read or the exact selected topic cannot be found, the lesson may still be generated as an unverified teaching draft, but it must not claim official syllabus alignment.
