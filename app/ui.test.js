// ============================================================
// DCB Playground – interface tests.
//
// `evaluate.test.js` exercises what a model *means*; this exercises the
// small pure layer the interface is built out of – the draft a
// projection is edited as, the body that draft becomes, the words a
// card reads. Everything here is a function of its arguments, which is
// why it can be tested at all: the rendering around it is not, and is
// deliberately not reached.
//
// The page's script is loaded into the same `vm` context as the model,
// behind a DOM stub thin enough to be obviously inert. Nothing in it
// runs at load: the app boots on `DOMContentLoaded`, and the stub never
// fires one.
//
// Run with `node app/ui.test.js`.
// ============================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createSandbox, loadApp, makeChecker, swap, textOf, findAll } = require('./test-harness.js');

const APP = __dirname;

const { sandbox, store, sessionStore, dispatch, listening } = createSandbox();

// `state` and the page's own functions live in the script's lexical
// scope, not as properties of the context object – the same as they
// would on `window` in a browser. The trailer hands out the few this
// drives, the way `print-model.js` reaches `PREDEFINED_MODELS`.
loadApp(sandbox, ['model.js', 'evaluate.js', 'dsl.js', 'shared.js'], {
  withPage: true,
  trailer: 'globalThis.state = state; globalThis.render = render; globalThis.session = session;'
    + ' globalThis.closeForms = closeForms; globalThis.codeView = codeView; globalThis.UNGROUPED = UNGROUPED;'
    + ' globalThis.PREDEFINED_MODELS = PREDEFINED_MODELS; globalThis.SHARE_LINK_MAX_LENGTH = SHARE_LINK_MAX_LENGTH;'
    + ' globalThis.EVENT_LOG_KEY = EVENT_LOG_KEY; globalThis.PAGE_BEHIND = PAGE_BEHIND;'
    + ' globalThis.NOTATION_GUIDE_URL = NOTATION_GUIDE_URL; globalThis.NOTATION_REFERENCE_URL = NOTATION_REFERENCE_URL;'
    + ' globalThis.HELP_FEATURES = HELP_FEATURES; globalThis.HELP_CLAIM = HELP_CLAIM; globalThis.HELP_FAQ = HELP_FAQ;'
    + ' globalThis.FEEDBACK_URL = FEEDBACK_URL; globalThis.ISSUES_URL = ISSUES_URL;',
});
const { check, eq, finish } = makeChecker();

// Many fixtures here record events by hand that no command of theirs
// emits, so the advisory saying so (11.0) is left out where a check is
// about something else; the shipped models are held to it whole.
const UNEMITTED = /^No command emits it\./;
const advisedOtherwise = (model) => sandbox.modelAdvisories(model).filter((a) => !UNEMITTED.test(a.message));

const {
  loadPredefinedModel, projectState,
  projectionDraftFrom, cleanProjectionBody, blankProjectionDraft,
  initialValueWords, defaultInitialValue, operationsFor,
  projectionTypeOptions, handlerValueChoices,
  projectionReaders, effectsOf, typeLabel, literalOfType, blankSlotValue,
  createDcbModel, partitionCells, projectionScenariosFor,
} = sandbox;

// Many fixtures here state a command the way it reads without branches
// – its rules, then what it emits – and read it back so. `lists` gives a
// stored command that way (a copy, its `steps` kept, the lists as the
// pages edit them – `commandLists`), and the writers below put the two
// lists back into the steps they came from (`withCommandLists`).
function lists(body) {
  if (!body) return body;
  const copy = JSON.parse(JSON.stringify(body));
  return Object.assign(copy, sandbox.commandLists(copy));
}
function unlists(kind, body) {
  if (kind !== 'command-definition' || !body || (body.conditions === undefined && body.publishes === undefined)) return body;
  const { conditions, publishes, ...rest } = body;
  const kept = sandbox.commandLists(rest);
  return { ...rest, steps: sandbox.withCommandLists(rest.steps, conditions || kept.conditions, publishes || kept.publishes) };
}
const addDefinition = (kind, id, name, body) => sandbox.addDefinition(kind, id, name, unlists(kind, body));
const updateDefinition = (kind, id, name, body) => sandbox.updateDefinition(kind, id, name, unlists(kind, body));

// An event a fixture adds, tagged by every tag-typed value it holds –
// what an author listing them all would write. Events are tagged only
// by what they list (8.0); fixtures that test the list itself spell
// `tags` out, and this leaves a given list alone.
function addTaggedEvent(id, name, body) {
  const tags = body.tags || sandbox.tagPathsOf(sandbox.projectState()[id], body.properties);
  return sandbox.addDefinition('event-definition', id, name, { ...body, tags });
}

// Two fixtures as the code view writes them: the course example with
// its course and student projections in groups and its commands
// reading them through group aliases (`course.capacity`), and the same
// with schedules – hourly slots, and a rescheduling whose boundary is
// a chain of three calls. They are what the retired `course-entities`
// and `course-schedules` became on import (`groupsFromEntities`).
const FIXTURE_TEXTS = {
  'course-groups': `model "Course Example (with groups)"

// Types
enum CourseStatus { NonExistent, Existent, Archived }
tag type StudentId = string
tag type CourseId = string

// Events
event CourseDefined { tag courseId: CourseId, capacity: integer }
event CourseCapacityChanged { tag courseId: CourseId, newCapacity: integer }
event CourseArchived { tag courseId: CourseId }
event StudentRegistered { tag studentId: StudentId }
event StudentSubscribedToCourse { tag courseId: CourseId, tag studentId: StudentId }
event StudentUnsubscribedFromCourse { tag courseId: CourseId, tag studentId: StudentId }

// Groups
@icon("🧑‍🎓")
group Student (tag studentId: StudentId) {
  projection exists: boolean = false {
    on StudentRegistered => set true
  }

  projection subscriptionCount: integer = 0 {
    on StudentSubscribedToCourse => increment 1
    on StudentUnsubscribedFromCourse => decrement 1
  }
}

@icon("📚")
group Course (tag courseId: CourseId) {
  projection status: CourseStatus = NonExistent {
    on CourseDefined => set Existent
    on CourseArchived => set Archived
  }

  projection capacity: integer = 0 {
    on CourseDefined => set event.data.capacity
    on CourseCapacityChanged => set event.data.newCapacity
  }

  projection subscriptionCount: integer = 0 {
    on StudentSubscribedToCourse => increment 1
    on StudentUnsubscribedFromCourse => decrement 1
  }

  projection subscribedStudentIds: StudentId[] = [] {
    on StudentSubscribedToCourse => append event.data.studentId
    on StudentUnsubscribedFromCourse => remove event.data.studentId
  }
}

// Commands
@feature("Course management")
command DefineCourse(courseId: CourseId, capacity: integer) {
  alias course = Course(courseId)

  require course.status == NonExistent
    else reject "Course already exists"

  emit CourseDefined { courseId, capacity }
}

@feature("Course management")
command ChangeCourseCapacity(courseId: CourseId, newCapacity: integer) {
  alias course = Course(courseId)

  require course.status == Existent
    else reject "Course is not active"
  require course.subscriptionCount <= newCapacity
    else reject "Course has more subscriptions than that"

  emit CourseCapacityChanged { courseId, newCapacity }
}

@feature("Course management")
command ArchiveCourse(courseId: CourseId) {
  alias course = Course(courseId)

  require course.status == Existent
    else reject "Course is not active"

  emit CourseArchived { courseId }
}

@feature("Student registration")
command RegisterStudent(studentId: StudentId) {
  alias student = Student(studentId)

  require student.exists is false
    else reject "Student is already registered"

  emit StudentRegistered { studentId }
}

@feature("Enrolment")
command SubscribeStudentToCourse(courseId: CourseId, studentId: StudentId) {
  alias course = Course(courseId)
  alias student = Student(studentId)

  require course.status == Existent
    else reject "Course is not active"
  require student.exists is true
    else reject "Student is not registered"
  require course.subscriptionCount < course.capacity
    else reject "Course is full"
  require course.subscribedStudentIds not contains studentId
    else reject "Student is already subscribed"
  require student.subscriptionCount < 10
    else reject "Student is subscribed to too many courses"

  emit StudentSubscribedToCourse { courseId, studentId }
}

@feature("Enrolment")
command UnsubscribeStudentFromCourse(courseId: CourseId, studentId: StudentId) {
  alias course = Course(courseId)

  require course.status == Existent
    else reject "Course is not active"
  require course.subscribedStudentIds contains studentId
    else reject "Student is not subscribed"

  emit StudentUnsubscribedFromCourse { courseId, studentId }
}

`,
  'course-schedules': `model "Course Example (with schedules)"

// Types
enum CourseStatus { NonExistent, Existent, Archived }
tag type StudentId = string
tag type CourseId = string { pattern: "^c[0-9]+$" }
type TimeSlot = string { pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}$" }

// Events
event CourseDefined { tag courseId: CourseId, capacity: integer, slots: TimeSlot[] }
event CourseCapacityChanged { tag courseId: CourseId, newCapacity: integer }
event CourseArchived { tag courseId: CourseId }
event StudentRegistered { tag studentId: StudentId }
event StudentSubscribedToCourse { tag courseId: CourseId, tag studentId: StudentId }
event StudentUnsubscribedFromCourse { tag courseId: CourseId, tag studentId: StudentId }
event CourseRescheduled { tag courseId: CourseId, slots: TimeSlot[] }

// Groups
@icon("🧑‍🎓")
group Student (tag studentId: StudentId) {
  projection exists: boolean = false {
    on StudentRegistered => set true
  }

  projection subscriptionCount: integer = 0 {
    on StudentSubscribedToCourse => increment 1
    on StudentUnsubscribedFromCourse => decrement 1
  }

  projection subscribedCourseIds: CourseId[] = [] {
    on StudentSubscribedToCourse => append event.data.courseId
    on StudentUnsubscribedFromCourse => remove event.data.courseId
  }
}

@icon("📚")
group Course (tag courseId: CourseId) {
  projection status: CourseStatus = NonExistent {
    on CourseDefined => set Existent
    on CourseArchived => set Archived
  }

  projection capacity: integer = 0 {
    on CourseDefined => set event.data.capacity
    on CourseCapacityChanged => set event.data.newCapacity
  }

  projection subscriptionCount: integer = 0 {
    on StudentSubscribedToCourse => increment 1
    on StudentUnsubscribedFromCourse => decrement 1
  }

  projection subscribedStudentIds: StudentId[] = [] {
    on StudentSubscribedToCourse => append event.data.studentId
    on StudentUnsubscribedFromCourse => remove event.data.studentId
  }

  projection slots: TimeSlot[] = [] {
    on CourseDefined => set event.data.slots
    on CourseRescheduled => set event.data.slots
  }
}

// Projections
untagged projection CourseNumbering: CourseId = "c1" {
  on CourseDefined => set successor(event.data.courseId)
}

// Commands
@feature("Course management")
command DefineCourse(capacity: integer, slots: TimeSlot[]) {
  alias courseNumbering = CourseNumbering()

  emit CourseDefined { courseId: courseNumbering, capacity, slots }
}

@feature("Course management")
command ChangeCourseCapacity(courseId: CourseId, newCapacity: integer) {
  alias course = Course(courseId)

  require course.status == Existent
    else reject "Course is not active"
  require course.subscriptionCount <= newCapacity
    else reject "Course has more subscriptions than that"

  emit CourseCapacityChanged { courseId, newCapacity }
}

@feature("Course management")
command ArchiveCourse(courseId: CourseId) {
  alias course = Course(courseId)

  require course.status == Existent
    else reject "Course is not active"

  emit CourseArchived { courseId }
}

@feature("Student registration")
command RegisterStudent(studentId: StudentId) {
  alias student = Student(studentId)

  require student.exists is false
    else reject "Student is already registered"

  emit StudentRegistered { studentId }
}

@feature("Enrolment")
command SubscribeStudentToCourse(courseId: CourseId, studentId: StudentId) {
  alias course = Course(courseId)
  alias student = Student(studentId)
  alias others = Course(each student.subscribedCourseIds)

  require course.status == Existent
    else reject "Course is not active"
  require student.exists is true
    else reject "Student is not registered"
  require course.subscriptionCount < course.capacity
    else reject "Course is full"
  require course.subscribedStudentIds not contains studentId
    else reject "Student is already subscribed"
  require student.subscriptionCount < 10
    else reject "Student is subscribed to too many courses"
  require others.slots not containsAny course.slots
    else reject "Course clashes with the student's schedule"

  emit StudentSubscribedToCourse { courseId, studentId }
}

@feature("Enrolment")
command UnsubscribeStudentFromCourse(courseId: CourseId, studentId: StudentId) {
  alias course = Course(courseId)

  require course.status == Existent
    else reject "Course is not active"
  require course.subscribedStudentIds contains studentId
    else reject "Student is not subscribed"

  emit StudentUnsubscribedFromCourse { courseId, studentId }
}

@feature("Course management")
command RescheduleCourse(courseId: CourseId, slots: TimeSlot[]) {
  alias course = Course(courseId)
  alias students = Student(each course.subscribedStudentIds)
  alias theirs = Course(each students.subscribedCourseIds)

  require course.status == Existent
    else reject "Course is not active"
  require theirs.slots not containsAny slots
    else reject "Slots clash with a subscriber's other course"

  emit CourseRescheduled { courseId, slots }
}

`,
};
// The model most tests here build: the course example, read through
// groups.
const GROUPED = 'course-groups';

// The course example with its course projections in a group – `Course
// (tag courseId: CourseId)` owning status, capacity, subscriptionCount
// and subscribedStudentIds – as a model that uses groups reads. Built
// through the moves, so every read of them was rewritten on the way in
// (`Course(courseId).status`).
const COURSE_PROJECTIONS = ['CourseStatus', 'CourseCapacity', 'CourseSubscriptionCount', 'CourseSubscribedStudentIds'];
function grouped(slug = 'course-simple') {
  const built = build(slug);
  sandbox.createGroup(built.id, 'Course', { name: 'courseId', tagType: 'CourseId' }, { icon: '📚' });
  for (const name of COURSE_PROJECTIONS) sandbox.moveProjectionIntoGroup(built.id, name, 'Course');
  return built;
}

// A model built from seed layers alone, for the tests that want a
// layer the shipped forms leave out.
function seeded(name, ...seeds) {
  store.clear();
  sandbox.bumpLogRevision();
  store.set('dcb-playground:experimental', 'on');
  const id = sandbox.createDcbModel(name);
  for (const seed of seeds) sandbox[seed](id);
  return { id, model: () => projectState()[id] };
}

// A predefined model, by its slug or its index in `PREDEFINED_MODELS`.
function build(which) {
  // Clearing the store is a write `appendEvents` never sees, so the
  // projection cache is told the world moved underneath it.
  store.clear();
  sandbox.bumpLogRevision();
  // Some of what is exercised here is experimental; the flag-off pages
  // have their own block.
  store.set('dcb-playground:experimental', 'on');
  if (FIXTURE_TEXTS[which]) {
    const id = sandbox.createDcbModel(which);
    sandbox.applyModelSource(id, FIXTURE_TEXTS[which]);
    return { id, model: () => projectState()[id] };
  }
  const index = typeof which === 'string' ? sandbox.PREDEFINED_MODELS.findIndex((m) => m.slug === which) : which;
  const id = loadPredefinedModel(index);
  return { id, model: () => projectState()[id] };
}

// ---------------------------------------------------------------
// The draft a projection is edited as, and the body it becomes.
// ---------------------------------------------------------------
{
  const { id, model } = build('course-simple');

  check('a draft round-trips a declared projection unchanged', () => {
    const stored = model()['projection-definitions'].CourseCapacity;
    const draft = projectionDraftFrom(stored);
    eq(cleanProjectionBody(draft), stored, 'through the editor and back');
  });

  check('a draft round-trips an enum-valued projection unchanged', () => {
    const stored = model()['projection-definitions'].CourseStatus;
    eq(cleanProjectionBody(projectionDraftFrom(stored)), stored, 'enum members survive');
  });

  check('a draft round-trips a list projection unchanged', () => {
    const stored = model()['projection-definitions'].CourseSubscribedStudentIds;
    eq(cleanProjectionBody(projectionDraftFrom(stored)), stored, 'a list survives');
  });

  check('a round-tripped draft is still accepted by the model', () => {
    const stored = model()['projection-definitions'].CourseSubscriptionCount;
    updateDefinition('projection-definition', id, 'CourseSubscriptionCount',
      cleanProjectionBody(projectionDraftFrom(stored)));
    eq(model()['projection-definitions'].CourseSubscriptionCount, stored, 'unchanged after a save');
  });

  check('the sanitiser drops whatever the editor kept for itself', () => {
    const draft = projectionDraftFrom(model()['projection-definitions'].CourseCapacity);
    draft.advancedBy = [{ event: '', property: '' }];   // the stray key that used to ship
    draft.handlers[0].valueText = '42';
    const body = cleanProjectionBody(draft);
    eq('advancedBy' in body, false, 'no stray key reaches the model');
    eq(Object.keys(body.handlers[0]).sort(), ['event', 'operation', 'value'], 'a handler is three fields');
  });

  check('a literal typed into a handler becomes that literal', () => {
    const draft = projectionDraftFrom(model()['projection-definitions'].CourseSubscriptionCount);
    // What `operandPicker` writes when someone picks "a value…" and
    // types into the box beside it.
    draft.handlers[0].value = ' literal';
    draft.handlers[0].valueText = '5';
    eq(cleanProjectionBody(draft).handlers[0].value, 5, 'a number, not the string "5"');
  });

  check('a half-written handler is dropped rather than stored', () => {
    const draft = projectionDraftFrom(model()['projection-definitions'].CourseCapacity);
    draft.handlers.push({ event: '', operation: 'set', value: '' });
    eq(cleanProjectionBody(draft).handlers.length, 2, 'the two that name an event');
  });
}

// ---------------------------------------------------------------
// The operand picker never shows a row its draft does not hold.
// A `<select>` already showing a row fires nothing when it is picked,
// so the mismatch is a row no one can choose – which is how a
// projection handler over an event with no field of its type got
// stuck on "a value…" with no box to type in.
// ---------------------------------------------------------------
{
  const { operandPicker, draftOperand, eventFieldChoice } = sandbox;
  const capacity = eventFieldChoice({ name: 'capacity' });

  check('a lone literal row is just its box, and the draft is a literal', () => {
    const draft = { value: '' };
    const out = operandPicker([], draft, 'value');
    eq(out.map((n) => n.tag), ['input'], 'no one-option select in front of it');
    eq(out[0].attributes.placeholder, 'a value…', 'the box says what it wants');
    out[0].oninput({ target: { value: '5' } });
    eq(draftOperand(draft, 'value'), 5, 'what is typed is the operand');
  });

  check('a lone operand reads as itself, and is the draft', () => {
    const draft = { value: '' };
    const out = operandPicker([capacity], draft, 'value', { allowLiteral: false });
    eq(out.length, 1, 'one node');
    eq(out[0].tag, 'span', 'text, not a control');
    eq(textOf(out[0]), 'event.data.capacity', 'the whole path, as the closed face would');
    eq(draftOperand(draft, 'value'), { eventProperty: 'capacity' }, 'and the draft holds it');
  });

  check('with a choice, the draft holds the row on show', () => {
    const draft = { value: '' };
    const out = operandPicker([capacity], draft, 'value');
    eq(out.map((n) => n.tag), ['select'], 'a picker, the first row showing');
    eq(draft.value, capacity[0], 'and the first row picked');
  });

  check('an id field is offered to a string projection, and painting the editor keeps a stored field', () => {
    const { id, model } = build('course-simple');
    sandbox.setActiveModelId(id);
    sandbox.applyModelSource(id, sandbox.modelToSource(model())
      + '\nprojection CourseId (tag courseId: CourseId): string = null {\n  on CourseDefined => set event.data.courseId\n}\n'
      + '\nprojection CapacityText (tag courseId: CourseId): string = null {\n  on CourseDefined => set event.data.capacity\n}\n');
    const event = model()['event-definitions'].CourseDefined;
    const offered = (projection) => sandbox.handlerValueChoices(model(), model()['projection-definitions'][projection], event, 'set')
      .map(([value]) => value);
    eq(offered('CourseId').includes('{"eventProperty":"courseId"}'), true, 'a value type over string is a string');
    eq(offered('CapacityText').includes('{"eventProperty":"capacity"}'), false, 'an integer is not');
    for (const name of ['CourseId', 'CapacityText']) {
      sandbox.state.view = 'projections';
      sandbox.state.projDraft = { name, body: projectionDraftFrom(model()['projection-definitions'][name]) };
      sandbox.state.projTab = 'definition';
      sandbox.renderProjections(model(), sandbox.document.createElement('div'));
      eq(cleanProjectionBody(sandbox.state.projDraft.body).handlers, model()['projection-definitions'][name].handlers,
        `${name}: painting it changed nothing`);
    }
    sandbox.state.projDraft = null;
  });

  check('a "+ New…" door is never taken while a value is on offer', () => {
    const draft = { value: '' };
    const out = operandPicker([], draft, 'value', { onNew: () => {} });
    eq(draft.value, ' literal', 'the literal, not the door');
    eq(out.map((n) => n.tag), ['select', 'input'], 'and its box is there');
  });

  check('a picker with a placeholder is asking, and is left unanswered', () => {
    const draft = { right: '' };
    const out = operandPicker([], draft, 'right', { placeholder: '– what? –' });
    eq(out.map((n) => n.tag), ['select'], 'still a picker');
    eq(draft.right, '', 'nothing answered for the author');
  });
}

// ---------------------------------------------------------------
// The same seam, for a derived projection.
// ---------------------------------------------------------------
{
  const { model } = build('content-decisions-derived');

  check('a draft round-trips a derived projection unchanged', () => {
    const stored = model()['projection-definitions'].DocumentHasPendingChanges;
    eq(cleanProjectionBody(projectionDraftFrom(stored)), stored, 'through the editor and back');
  });

  check('a derived body always stores as one boolean, whatever the draft says', () => {
    const draft = projectionDraftFrom(model()['projection-definitions'].DocumentHasPendingChanges);
    draft.valueType = 'string';
    draft.isList = true;
    const body = cleanProjectionBody(draft);
    eq(body.valueType, 'boolean', 'the predicate\'s outcome');
    eq(body.isList, false, 'and one of it');
  });

  check('the ledger says what kind of value it is', () => {
    eq(sandbox.kindLabel(model()['projection-definitions'].DocumentHasPendingChanges),
      'derived', 'beside the type');
  });
}

// ---------------------------------------------------------------
// The new editors, exercised as far as "it ran": the derived detail
// and its open editor on the derived variant. A stub cannot say what they
// looked like; it can say every branch painted.
// ---------------------------------------------------------------
{
  check('the derived detail and its editor render without throwing', () => {
    const { id, model } = build('content-decisions-derived');
    sandbox.setActiveModelId(id);
    store.set('dcb-playground:experimental', 'on');
    sandbox.state.view = 'projections';
    sandbox.state.projDraft = {
      name: 'DocumentHasPendingChanges',
      body: sandbox.projectionDraftFrom(model()['projection-definitions'].DocumentHasPendingChanges),
    };
    sandbox.render();
    // Half-written too: an operand with no projection picked yet is
    // the state every keystroke passes through.
    sandbox.state.projDraft.body.derived.rightHandSide = '';
    sandbox.render();
    sandbox.closeForms();
  });
}

// ---------------------------------------------------------------
// A new projection's draft.
// ---------------------------------------------------------------
{
  const { id, model } = build(GROUPED);

  check('a blank draft is valid the moment it is created', () => {
    const draft = blankProjectionDraft(model());
    addDefinition('projection-definition', id, 'Untouched', cleanProjectionBody(draft));
    eq(model()['projection-definitions'].Untouched.handlers, [], 'nothing moves it yet');
  });

  check("a blank grouped projection's draft is tagged by its group's tag", () => {
    eq(blankProjectionDraft(model(), 'Course').tags, [{ name: 'courseId', tagType: 'CourseId' }], 'the one tag it is read by');
    eq(blankProjectionDraft(model()).tags, null, 'one read on its own has not said yet');
  });

  check('a blank draft starts where its type starts, explicitly', () => {
    const draft = blankProjectionDraft(model(), 'Course');
    draft.valueType = 'integer';
    eq(defaultInitialValue(model(), draft), 0, 'an integer');
    draft.valueType = 'boolean';
    eq(defaultInitialValue(model(), draft), false, 'a boolean');
    draft.isList = true;
    eq(defaultInitialValue(model(), draft), [], 'a list');
  });

}

// ---------------------------------------------------------------
// What a card says.
// ---------------------------------------------------------------
{
  const { model } = build('pricing-simple');

  check('null, "" and [] each keep their own spelling', () => {
    eq(initialValueWords(null), 'null', 'null');
    eq(initialValueWords(''), '""', 'the empty string, visibly a value');
    eq(initialValueWords([]), '[]', 'an empty list');
    eq(initialValueWords(['a', 'b']), '"a", "b"', 'a list with things in it');
    eq(initialValueWords({ enumMember: 'Existent' }), 'Existent', 'an enum member');
    eq(initialValueWords({ count: 2, odd: false }), '{"count":2,"odd":false}',
      'a record, as the JSON it is');
  });

  check('a row says what a projection is read by, as the tag it is', () => {
    const cells = partitionCells(model(), 'ProductCurrentPrice');
    eq(cells.length, 1, 'one way it is read, one tag');
    eq(textOf(cells[0]).includes('Product id'), true, `got: ${textOf(cells[0])}`);
    eq(cells[0].className, 'chip tag', 'drawn as a tag');
  });

  check('an untagged projection says so as an absence, not as a tag', () => {
    const numbering = build('course-sequence').model();
    const cells = partitionCells(numbering, 'CourseNumbering');
    eq(cells.length, 1, 'one cell');
    eq(cells[0].className, 'chip unset', 'dashed and unfilled, like every other nothing here');
    eq(textOf(cells[0]), 'untagged', 'and says what it is');
  });

  check('a type reads the same whether it is a member or a projection', () => {
    eq(typeLabel({ propertyType: 'Money', isList: false }), 'Money', 'an event field');
    eq(typeLabel({ valueType: 'Money', isList: false }), 'Money', 'a projection');
    eq(typeLabel({ valueType: 'StudentId', isList: true }), 'StudentId[]', 'a list of them');
  });
}

// ---------------------------------------------------------------
// What the editor offers.
// ---------------------------------------------------------------
{
  const { id, model } = build('course-simple');

  check('an integer projection is offered increment and decrement', () => {
    eq(operationsFor(model(), { valueType: 'integer', isList: false }),
      ['set', 'increment', 'decrement'], 'the arithmetic ones');
  });

  check('a list projection is offered append and remove', () => {
    eq(operationsFor(model(), { valueType: 'StudentId', isList: true }),
      ['set', 'append', 'remove'], 'the list ones');
  });

  check('boolean is a type a projection may hold', () => {
    const offered = projectionTypeOptions(model()).map(([t]) => t);
    eq(offered.includes('boolean'), true, 'boolean is on the list');
    eq(offered.includes('Item'), false, 'a composite is not');
  });

  check('a list-typed event property is offerable to a list projection', () => {
    addTaggedEvent(id, 'StudentsEnrolled', { properties: [
      { name: 'courseId', propertyType: 'CourseId' },
      { name: 'studentIds', propertyType: 'StudentId', isList: true },
    ] });
    const draft = { valueType: 'StudentId', isList: true };
    const choices = handlerValueChoices(model(), draft, model()['event-definitions'].StudentsEnrolled, 'set')
      .map(([v]) => v);
    eq(choices.includes(JSON.stringify({ eventProperty: 'studentIds' })), true, `got: ${choices.join(' | ')}`);
  });

  check('a literal is read as the type it is typed into', () => {
    eq(literalOfType(model(), 'integer', '7'), 7, 'an integer');
    eq(literalOfType(model(), 'integer', 'seven'), undefined, 'refused, not coerced');
    eq(literalOfType(model(), 'boolean', 'yes'), true, 'a boolean');
    eq(literalOfType(model(), 'string', ''), '', 'the empty string is a string');
  });

  check('a fresh slot holds a value of its own type', () => {
    eq(blankSlotValue(model(), 'integer'), 0, 'an integer');
    eq(blankSlotValue(model(), 'boolean'), false, 'a boolean');
    eq(blankSlotValue(model(), 'CourseStatus'), { enumMember: 'NonExistent' }, 'the first member');
  });
}

// ---------------------------------------------------------------
// A record is a value no operation can advance: held by a projection
// it is the advisory that used to be a refusal, and never offered.
// ---------------------------------------------------------------
{
  const { id, model } = build('pricing-simple');

  check('a projection is never offered a record to hold', () => {
    const offered = projectionTypeOptions(model()).map(([t]) => t);
    eq(offered.includes('Item'), false, 'the composite stays off the list');
  });

  check('a declared projection may hold a record (11.0), but not a list of them', () => {
    addDefinition('projection-definition', id, 'ItemSnapshot', {
      valueType: 'Item', isList: false, initialValue: null, tags: [], handlers: [],
    });
    eq(sandbox.modelAdvisories(model()).some((a) => a.name === 'ItemSnapshot'), false, 'one record, replaced whole');
    addDefinition('projection-definition', id, 'ItemSnapshots', {
      valueType: 'Item', isList: true, initialValue: [], tags: [], handlers: [],
    });
    eq(sandbox.modelAdvisories(model()).some(
      (a) => a.name === 'ItemSnapshots' && /a list holds single values/.test(a.message)
    ), true, 'a list of records is stored, and reported');
  });

}

// ---------------------------------------------------------------
// Properties and projections, seen from either side.
// ---------------------------------------------------------------
{
  const { model } = build(GROUPED);

  check('an event knows every grouped projection it changes', () => {
    const effects = effectsOf(model(), 'StudentSubscribedToCourse');
    eq(effects.map((e) => `${e.group}.${e.property.name}`).sort(),
      ['Course.subscribedStudentIds', 'Course.subscriptionCount', 'Student.subscriptionCount'],
      'across both groups, by local name');
    eq(effects.map((e) => e.projectionName).sort(),
      ['Course.subscribedStudentIds', 'Course.subscriptionCount', 'Student.subscriptionCount'],
      'and names the projection behind each as it is read');
    eq(sandbox.projectionsHandling(model(), 'StudentSubscribedToCourse'), [],
      'the top-level ones are listed apart – here there are none');
  });
}

// ---------------------------------------------------------------
// The shipped models and the fixtures, against the schema they claim.
//
// Not a JSON Schema validator – there is none here, and a playground
// that needed one to run its own tests would be the first thing in this
// project to need a dependency. What it does check is the part that
// actually drifts: every `additionalProperties: false` object, against
// the keys the schema declares. A stray key rode out of the editor into
// every export once (`advancedBy`), and this is the check that would
// have caught it in the file rather than in someone's importer.
// ---------------------------------------------------------------
{
  const schema = JSON.parse(fs.readFileSync(path.join(APP, '..', 'dcb-model.schema.json'), 'utf8'));
  const defs = schema.$defs;

  const allowed = (defName) => Object.keys(defs[defName].properties || {});
  const requiredOf = (defName) => defs[defName].required || [];

  const conforms = (value, defName, where, report) => {
    const extra = Object.keys(value).filter((k) => !allowed(defName).includes(k));
    if (extra.length) report(`${where} carries ${extra.join(', ')}, which ${defName} does not declare`);
    for (const key of requiredOf(defName)) {
      if (!(key in value)) report(`${where} is missing ${key}, which ${defName} requires`);
    }
  };

  // A fixture carries authored scenarios, so it stands in for its
  // predefined model; every other one is checked as it exports.
  const fixtures = path.join(APP, '..', 'fixtures');
  const fixtureSlugs = fs.readdirSync(fixtures).filter((file) => file.endsWith('.dcb.json')).map((file) => file.replace(/\.dcb\.json$/, ''));
  const envelopes = [
    ...fixtureSlugs.map((slug) => [slug, JSON.parse(fs.readFileSync(path.join(fixtures, slug + '.dcb.json'), 'utf8'))]),
    ...sandbox.PREDEFINED_MODELS.flatMap((entry, index) => (fixtureSlugs.includes(entry.slug) ? []
      : [[entry.slug, sandbox.buildShareEnvelope(build(index).model(), [])]])),
  ];
  for (const [slug, envelope] of envelopes) {

    check(`${slug} conforms to the schema's closed objects`, () => {
      const problems = [];
      const report = (message) => problems.push(message);

      const topExtra = Object.keys(envelope).filter((k) => !(k in schema.properties));
      if (topExtra.length) report(`the document carries ${topExtra.join(', ')}`);
      for (const key of schema.required) {
        if (!(key in envelope)) report(`the document is missing ${key}`);
      }
      if (!new RegExp(schema.properties.dcbModelVersion.pattern).test(envelope.dcbModelVersion)) {
        report(`dcbModelVersion "${envelope.dcbModelVersion}" is not the major this schema describes`);
      }
      if (envelope.$schema !== schema.$id) {
        report(`$schema "${envelope.$schema}" is not this schema's $id`);
      }

      for (const group of envelope.groupDefinitions) {
        conforms(group, 'GroupDefinition', `group ${group.name}`, report);
        for (const inner of group.projections || []) {
          conforms(inner, 'GroupProjectionDefinition', `${group.name}.${inner.name}`, report);
        }
      }
      for (const projection of envelope.projectionDefinitions) {
        conforms(projection, 'ProjectionDefinition', `projection ${projection.name}`, report);
        for (const handler of projection.handlers || []) {
          conforms(handler, 'PropertyHandler', `${projection.name} on ${handler.event}`, report);
        }
      }
      for (const event of envelope.eventDefinitions) {
        conforms(event, 'EventDefinition', `event ${event.name}`, report);
        for (const p of event.properties || []) {
          conforms(p, 'PropertyDefinition', `${event.name}.${p.name}`, report);
        }
      }
      for (const command of envelope.commandDefinitions) {
        conforms(command, 'CommandDefinition', `command ${command.name}`, report);
      }
      for (const type of envelope.customTypeDefinitions) {
        conforms(type, 'CustomTypeDefinition', `type ${type.name}`, report);
      }
      for (const spec of envelope.projectionScenarioDefinitions || []) {
        conforms(spec, 'ProjectionScenarioDefinition', `scenario ${spec.id}`, report);
      }

      if (problems.length) throw new Error(problems.join('; '));
    });

    check(`${slug} scenarios name a projection that exists, with the arguments it takes`, () => {
      const projections = new Map(envelope.projectionDefinitions.map((p) => [p.name, p]));
      const problems = [];
      for (const spec of envelope.projectionScenarioDefinitions || []) {
        const projection = projections.get(spec.projection);
        if (!projection) {
          problems.push(`${spec.id} is about the unknown ${spec.projection}`);
          continue;
        }
        const slots = projection.arguments || [];
        const supplied = Object.keys(spec.arguments || {}).sort();
        const expected = slots.map((s) => s.name).sort();
        if (JSON.stringify(supplied) !== JSON.stringify(expected)) {
          problems.push(`${spec.id} reads ${spec.projection} with [${supplied}], which takes [${expected}]`);
        }
      }
      if (problems.length) throw new Error(problems.join('; '));
    });

    // The scenarios a model carries, actually run. A stored Then that
    // was right when it was written and is wrong now is exactly what a
    // scenario exists to report – but one shipped wrong from the start
    // reports nothing, it just cries wolf on first open. This is the
    // check that a seed's hand-written Then is the real one.
    check(`${slug} ships no scenario that is already drifted or broken`, () => {
      const held = new Map();
      const local = {
        console,
        localStorage: {
          getItem: (k) => (held.has(k) ? held.get(k) : null),
          setItem: (k, v) => held.set(k, String(v)),
          removeItem: (k) => held.delete(k),
        },
      };
      local.globalThis = local;
      vm.createContext(local);
      vm.runInContext(['model.js', 'evaluate.js']
        .map((f) => fs.readFileSync(path.join(APP, f), 'utf8')).join('\n;\n'), local, { filename: 'p.js' });

      // Two statements, not one: a member expression evaluates its
      // object before its key, so importing *inside* the brackets would
      // index a snapshot taken before the import ran.
      const loadedId = local.importModelFromEnvelope(envelope).modelId;
      const loaded = local.projectState()[loadedId];
      const problems = [];
      for (const [key, body] of Object.entries(loaded['scenario-definitions'] || {})) {
        const result = local.runScenario(loaded, body);
        if (result.status !== 'current') problems.push(`command scenario ${key}: ${result.status}`);
      }
      for (const [key, body] of Object.entries(loaded['projection-scenario-definitions'] || {})) {
        const result = local.runProjectionScenario(loaded, body);
        if (result.status !== 'current') {
          problems.push(`projection scenario ${key}: ${result.status} `
            + (result.reason || `expected ${JSON.stringify(result.expected)}, got ${JSON.stringify(result.actual)}`));
        }
      }
      if (problems.length) throw new Error(problems.join('; '));
    });

    // A group's projections are read by its one tag, so one fits when
    // every event it handles is tagged by a value of that tag's type.
    check(`${slug} groups only projections every event they handle can reach`, () => {
      const events = new Map(envelope.eventDefinitions.map((e) => [e.name, e]));
      const problems = [];
      for (const group of envelope.groupDefinitions) {
        for (const inner of group.projections || []) {
          for (const handler of inner.handlers || []) {
            const event = events.get(handler.event) || { properties: [], tags: [] };
            const tagged = (event.tags || []).some((path) => {
              const property = (event.properties || []).find((p) => p.name === path);
              return property && property.propertyType === group.tag.tagType;
            });
            if (!tagged) problems.push(`${group.name}.${inner.name}: ${handler.event} is tagged by no ${group.tag.tagType}`);
          }
        }
      }
      if (problems.length) throw new Error(problems.join('; '));
    });
  }
}

// ---------------------------------------------------------------
// The gestures, end to end.
//
// These call what the buttons call. The DOM they paint into is inert,
// so what is being checked is the model afterwards – that adding a
// property really writes both halves, that wiring an event reaches the
// projection, that removing one takes the projection with it. The
// rendering is exercised too, but only as far as "it ran": a stub
// cannot tell you what it looked like, and pretending otherwise would
// be the worst kind of passing test.
// ---------------------------------------------------------------
{
  const { id, model } = build(GROUPED);
  // `run` repaints on success, and a repaint reads whichever model is
  // open – which is stored, not held – so a gesture cannot be driven
  // until one has been opened.
  sandbox.setActiveModelId(id);
  const active = () => sandbox.activeModel();

  check('the page renders every view without throwing', () => {
    // With the flag both ways: the overview pages render only with it
    // on, everything else either way – a group's section open or not.
    for (const flag of ['off', 'on']) {
      store.set('dcb-playground:experimental', flag);
      for (const open of [{}, { Course: true, Student: true }]) {
        sandbox.state.groupOpen = open;
        for (const view of ['overview', 'slice', 'types', 'projections', 'events', 'eventmodel', 'coupling', 'rulemap', 'metro', 'sandbox']) {
          sandbox.state.view = view;
          sandbox.state.slice = 'SubscribeStudentToCourse';
          sandbox.render();
        }
      }
    }
    sandbox.state.groupOpen = {};
    sandbox.state.view = 'projections';
  });

  check('wiring an event reaches a grouped projection, read by its group\'s tag', () => {
    sandbox.addGroupProjection(id, 'Course', 'seatCount', {
      valueType: 'integer', isList: false, initialValue: 0, handlers: [],
    });
    sandbox.patch('projection-definition', 'Course.seatCount', (b) => {
      b.handlers = [{ event: 'CourseDefined', operation: 'set', value: { eventProperty: 'capacity' } }];
    });
    const inner = model()['group-definitions'].Course.projections.find((p) => p.name === 'seatCount');
    eq(inner.handlers.length, 1, 'stored in the group');
    eq('tags' in inner, false, 'with no tag of its own');
    const log = [{ type: 'CourseDefined', data: { courseId: 'c1', capacity: 12 } }];
    eq(sandbox.foldProjection(model(), log, 'Course.seatCount', { tags: { courseId: 'c1' } }), 12,
      'and folded by its qualified name');
  });

  check('the shared editor renders for a grouped projection and a top-level one alike', () => {
    store.set('dcb-playground:experimental', 'on');
    const painted = (name) => {
      const main = sandbox.document.createElement('div');
      sandbox.state.view = 'projections';
      sandbox.state.groupOpen = { Course: true };
      sandbox.state.projDraft = { name, body: projectionDraftFrom(sandbox.projectionsOf(model())[name]) };
      sandbox.state.projTab = 'definition';
      sandbox.renderProjections(model(), main);
      return textOf(main);
    };
    sandbox.addDefinition('projection-definition', id, 'CourseNumbering', {
      tags: [], valueType: 'CourseId', isList: false, initialValue: 'c1',
      handlers: [{
        event: 'CourseDefined', operation: 'set',
        value: { successor: { eventProperty: 'courseId' } },
      }],
    });
    eq(painted('Course.capacity').includes('cardinality'), true, 'the editor, in its group');
    eq(painted('CourseNumbering').includes('cardinality'), true, 'and the same editor, at the top level');
    // And a brand-new one, which is the form with no stored definition
    // behind it.
    sandbox.state.projDraft = null;
    sandbox.state.newProjection = true;
    sandbox.render();
    sandbox.state.newProjection = null;
    sandbox.state.groupOpen = {};
  });

  check('the editor renders a grouped projection, and round-trips it', () => {
    sandbox.addDefinition('projection-definition', id, 'Course.touches', {
      valueType: 'integer',
      isList: false,
      initialValue: 0,
      handlers: [{ event: 'CourseDefined', operation: 'increment', value: 1 }],
    });
    sandbox.state.projDraft = {
      name: 'Course.touches',
      body: projectionDraftFrom(sandbox.projectionsOf(model())['Course.touches']),
    };
    sandbox.state.view = 'projections';
    sandbox.state.groupOpen = { Course: true };
    sandbox.render();
    // And it survives the round trip a save puts it through.
    const sorted = (value) => JSON.parse(JSON.stringify(value, (key, v) => (v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v)));
    eq(sorted(cleanProjectionBody(sandbox.state.projDraft.body)),
      sorted(sandbox.projectionsOf(model())['Course.touches']), 'unchanged through the editor');
    sandbox.state.projDraft = null;
    sandbox.state.groupOpen = {};
  });
}

// ---------------------------------------------------------------
// Watching a projection in the sandbox.
//
// The sandbox drives commands against a throwaway log and lets you
// scrub back through it. A watched projection is folded at whatever
// position you are looking at – which is what makes a numbering
// legible: you see the value it would issue at every point, not just
// where some command happened to read it.
// ---------------------------------------------------------------
{
  const { id, model } = build('course-sequence');
  sandbox.setActiveModelId(id);
  const active = () => sandbox.activeModel();
  const session = sandbox.session;

  check('driving a command fills the sandbox log', () => {
    session.reset();
    sandbox.sessionRun(active(), 'DefineCourse', { capacity: 5 });
    sandbox.sessionRun(active(), 'DefineCourse', { capacity: 5 });
    eq(session.log.map((e) => e.data.courseId), ['c1', 'c2'], 'two courses, minted');
  });

  check('a reload loses nothing of the sandbox, and each model keeps its own', () => {
    session.reset();
    sandbox.sessionRun(active(), 'DefineCourse', { capacity: 5 });
    sandbox.sessionRun(active(), 'DefineCourse', { capacity: 5 });
    session.toggleWatch(sandbox.projectionWatch('CourseNumbering', []));
    session.seek(1);
    sandbox.state.sandboxDraft = { command: 'DefineCourse', arguments: { capacity: 7 } };
    session.save();
    // What a reload leaves: sessionStorage, and a fresh session over it.
    sandbox.state.sandboxDraft = null;
    const reloaded = sandbox.sandboxSession();
    reloaded.open(id);
    eq(reloaded.log.map((e) => e.data.courseId), ['c1', 'c2'], 'the run');
    eq(reloaded.steps.length, 2, 'its steps');
    eq(reloaded.position(), 1, 'the playhead');
    eq(reloaded.pinned.map((w) => w.projection), ['CourseNumbering'], 'the watches');
    eq(sandbox.state.sandboxDraft.arguments.capacity, 7, 'the draft');
    const other = sandbox.createDcbModel('Other');
    sandbox.switchToModel(other);
    eq([session.log.length, session.pinned.length, sandbox.state.sandboxDraft], [0, 0, null], 'another model starts empty');
    sandbox.switchToModel(id);
    eq(session.log.length, 2, 'and switching back finds the run put aside');
    sandbox.deleteDcbModel(other);
    session.save();
    eq(Object.keys(JSON.parse(sandbox.sessionStorage.getItem('dcb-playground:sandbox:' + sandbox.EVENT_LOG_KEY.split(':').pop()))), [id], 'a deleted model’s session is dropped');
    session.reset();
    sandbox.state.view = 'overview';
  });

  check('starting over throws the draft away with the run', () => {
    sandbox.sessionRun(active(), 'DefineCourse', { capacity: 5 });
    sandbox.state.sandboxDraft = { command: 'DefineCourse', arguments: { capacity: 7 } };
    session.reset();
    eq([session.log.length, sandbox.state.sandboxDraft], [0, null], 'nothing left of either');
  });

  check('the Store column shows what a step asked the store: its read, and the append after it', () => {
    session.reset();
    sandbox.sessionRun(active(), 'DefineCourse', { capacity: 5 });
    sandbox.sessionRun(active(), 'DefineCourse', { capacity: 5 });
    session.seek(Infinity);
    const column = sandbox.sandboxStore(active());
    const calls = findAll(column, (n) => /\bsbx-call\b/.test(n.className || ''));
    eq(calls.map((call) => textOf(findAll(call, (n) => n.className === 'verb')[0])), ['read', 'append'], 'a read, then the append');
    eq(textOf(calls[0]).includes('1 event'), true, 'what the read returned');
    eq(findAll(calls[0], (n) => /\bdq-box\b/.test(n.className || '')).length, 1, 'its query, as a box');
    const append = textOf(calls[1]);
    eq(append.includes('position 2') && append.includes('failIfEventsMatch') && append.includes('after: 1'), true,
      `where it landed, and its condition: ${append}`);
    session.seek(1);
    eq(findAll(sandbox.sandboxStore(active()), (n) => /\bsbx-call\b/.test(n.className || '')).length, 2,
      'and the first step, worked out against the log as it stood before it');
    session.seek(Infinity);
  });

  check('a step is decided once, the way it ran, and every tab shows that one decision', () => {
    session.reset();
    sandbox.sessionRun(active(), 'DefineCourse', { capacity: 5 });
    const step = session.stepAt(session.position());
    const replay = sandbox.stepReplay(active(), step);
    eq(replay.outcome.outcome, 'published', 'it goes through again');
    eq(replay.trace.map((t) => t.call), ['read', 'append'], 'through the store');
    eq(sandbox.stepReplay(active(), step) === replay, true, 'and is not decided again while nothing changed');
    eq(Object.keys(replay.outcome.reads), Object.keys(sandbox.evaluateCommand(active(), [], 'DefineCourse', { capacity: 5 }).reads),
      'Reads are the reads of the run that went through the store');
    const gone = { command: 'NoSuchCommand', args: {}, from: 0, to: 1 };
    const broken = sandbox.stepReplay(active(), gone);
    eq(broken.trouble.startsWith('No such command can no longer be worked out here'), true, `one sentence for it: ${broken.trouble}`);
    session.reset();
  });

  check('the panel under the timeline opens on Watched, and its tabs say what is behind them', () => {
    session.reset();
    sandbox.sessionRun(active(), 'DefineCourse', { capacity: 5 });
    sandbox.sessionRun(active(), 'DefineCourse', { capacity: 5 });
    const numbering = sandbox.projectionWatch('CourseNumbering', []);
    session.toggleWatch(numbering);
    sandbox.state.sandboxTab = 'watched';
    const tabsOf = (panel) => findAll(panel, (n) => /\bsbx-tab\b/.test(n.className || '')).map(textOf);
    try {
      let panel = sandbox.sandboxPanel(active());
      eq(tabsOf(panel)[0].includes('Watched') && tabsOf(panel)[0].includes('1 changed'), true,
        `the watch the step moved on is counted on its tab: ${tabsOf(panel)[0]}`);
      eq(findAll(panel, (n) => n.className === 'sbx-tiles')[0].children.length, 1, 'and shown as a tile');
      sandbox.state.sandboxTab = 'store';
      panel = sandbox.sandboxPanel(active());
      eq(tabsOf(panel)[2].includes('2 calls'), true, `Store counts its calls: ${tabsOf(panel)[2]}`);
      eq(findAll(panel, (n) => /\bsbx-call\b/.test(n.className || '')).length, 2, 'and lists them');
      sandbox.state.sandboxTab = 'decision';
      eq(textOf(sandbox.sandboxPanel(active())).includes('Append'), true, 'Decision: what it appended, read, and holds now');
    } finally {
      sandbox.state.sandboxTab = 'watched';
      session.toggleWatch(numbering);
    }
  });

  check('a watched projection folds at the position being looked at', () => {
    const watch = sandbox.projectionWatch('CourseNumbering', []);
    session.seek(Infinity);
    eq(sandbox.foldWatch(active(), watch), { value: 'c3' }, 'at the end, the next to issue');
    session.seek(1);
    eq(sandbox.foldWatch(active(), watch), { value: 'c2' }, 'one event in');
    session.seek(0);
    eq(sandbox.foldWatch(active(), watch), { value: 'c1' }, 'before anything');
    session.seek(Infinity);
  });

  check('watching is toggled by one identity, arguments included', () => {
    const global_ = sandbox.projectionWatch('CourseNumbering', []);
    eq(session.isWatched(global_), false, 'not watched to begin with');
    session.toggleWatch(global_);
    eq(session.isWatched(global_), true, 'watched');
    // The same projection at a different partition is a different watch.
    eq(session.isWatched(sandbox.projectionWatch('CourseNumbering', [{ tagType: 'TenantId', tagValue: 't1' }])), false,
      'another partition is another thing to watch');
    session.toggleWatch(global_);
    eq(session.isWatched(global_), false, 'unwatched');
  });

  check('a group instance and a projection are both watchable, side by side', () => {
    session.toggleWatch(sandbox.groupWatch('Course:c1'));
    session.toggleWatch(sandbox.projectionWatch('CourseNumbering', []));
    eq(session.pinned.map((w) => w.kind), ['group', 'projection'], 'one of each');
    sandbox.render();
  });

  check('a command reports the arguments it folded a projection at', () => {
    const result = sandbox.evaluateCommand(active(), [], 'DefineCourse', { capacity: 1 });
    eq(result.reads.courseNumbering.arguments, {}, 'the whole log, and it says so');
  });

  check('a projection can be watched before anything has happened', () => {
    session.reset();
    eq(sandbox.foldWatch(active(), sandbox.projectionWatch('CourseNumbering', [])), { value: 'c1' },
      'its initial value, which is the whole of what it states');
    sandbox.state.view = 'sandbox';
    sandbox.render();
    sandbox.sessionRun(active(), 'DefineCourse', { capacity: 5 });
  });

  check('the sandbox renders with things watched', () => {
    store.set('dcb-playground:experimental', 'on');
    session.toggleWatch(sandbox.projectionWatch('CourseNumbering', []));
    sandbox.state.view = 'sandbox';
    sandbox.render();
    // And with the watch picker open, which is the path a projection
    // nothing read is added through.
    sandbox.state.watchDraft = { projection: 'CourseNumbering', tags: [], arguments: {} };
    sandbox.render();
    sandbox.state.watchDraft = null;
    session.reset();
  });

  check('watching a second partition keeps the first – the form closes with the pin', () => {
    // Driven the way the browser drives it: `togglePinned` repaints,
    // and what that paint leaves on screen is what the next click
    // lands on. A paint with the draft still set used to leave the
    // submitted form open holding a stale closure – resubmitting it
    // carried the old arguments and unpinned the watch it had just
    // added, so watching two partitions ended with neither watched.
    session.reset();
    const names = ['CourseCapacity'];
    const realRender = sandbox.render;
    let screen = null;
    sandbox.render = () => { screen = sandbox.watchProjectionAdder(active(), names); };
    try {
      const watchAt = (id) => {
        sandbox.state.watchDraft = { projection: 'CourseCapacity', tags: { courseId: { tagType: 'CourseId', tagValue: '' } }, arguments: {} };
        sandbox.render();
        findAll(screen, (n) => n.tag === 'input')[0].onchange({ target: { value: id } });
        findAll(screen, (n) => n.tag === 'button' && textOf(n) === 'Watch it')[0].onclick();
      };
      const tags = (w) => Object.values(w.tags).map((t) => t.tagValue);
      watchAt('c1');
      eq(session.pinned.map(tags), [['c1']], 'the first is watched');
      eq(screen === null ? 0 : findAll(screen, (n) => n.tag === 'input').length, 0,
        'and the paint the pin triggered no longer shows the form');
      watchAt('c2');
      eq(session.pinned.map(tags), [['c1'], ['c2']], 'both reads stay watched');
    } finally {
      sandbox.render = realRender;
      session.reset();
    }
  });
}

// ---------------------------------------------------------------
// Identifiers already used are offered by tag type, in a model with no
// groups at all – a plain tag type such as CourseId is offered what
// was used.
// ---------------------------------------------------------------
{
  const { id, model } = build(sandbox.PREDEFINED_MODELS.findIndex((m) => m.slug === 'course-simple'));
  sandbox.setActiveModelId(id);
  const session = sandbox.session;

  check('a tag type offers what was used; a plain value does not', () => {
    eq(sandbox.suggestsIdentifiers(model(), 'CourseId'), true, 'a tag type');
    eq(sandbox.suggestsIdentifiers(model(), 'integer'), false, 'a capacity');
  });

  check('the sandbox offers the identifiers its run used, per type', () => {
    session.reset();
    sandbox.sessionRun(model(), 'DefineCourse', { courseId: 'c2', capacity: 5 });
    sandbox.sessionRun(model(), 'DefineCourse', { courseId: 'c1', capacity: 5 });
    sandbox.sessionRun(model(), 'RegisterStudent', { studentId: 's1' });
    session.seek(0);
    eq(sandbox.sandboxWhere(model()).suggest('CourseId'), ['c1', 'c2'],
      'every course so far, wherever the playhead is');
    eq(sandbox.sandboxWhere(model()).suggest('StudentId'), ['s1'], 'and only students for a student');
    session.reset();
  });

  check('a scenario offers the identifiers written in it', () => {
    const body = {
      command: 'SubscribeStudentToCourse',
      given: [{ event: 'CourseDefined', data: { courseId: 'c7', capacity: 1 } }],
      when: { arguments: { courseId: 'c8', studentId: 's1' } },
    };
    eq(sandbox.identifiersInUse(model(), body, 'CourseId'), ['c7', 'c8'], 'from the Given and the When');
  });
}

// ---------------------------------------------------------------
// Where a projection scenario is listed.
// ---------------------------------------------------------------
{
  const { id, model } = build('course-sequence');
  sandbox.setActiveModelId(id);

  const add = (body) => {
    const key = sandbox.generateId();
    sandbox.addDefinition('projection-scenario-definition', id, key, {
      ...body, then: sandbox.deriveProjectionScenarioThen(model(), body),
    });
    return key;
  };

  check('a scenario is listed under the one projection it is about', () => {
    const given = [{ event: 'CourseDefined', data: { courseId: 'c1', capacity: 4 } }];
    const key = add({ projection: 'CourseCapacity', tags: { courseId: { tagType: 'CourseId', tagValue: 'c1' } }, given });
    eq(projectionScenariosFor(model(), 'CourseCapacity').map((e) => e.key).includes(key), true,
      'under the projection it names');
    eq(projectionScenariosFor(model(), 'CourseStatus').map((e) => e.key).includes(key), false,
      'and under no other, however much they share a Given');
  });

  check('several projections over one Given are several scenarios', () => {
    const given = [{ event: 'CourseDefined', data: { courseId: 'c1', capacity: 4 } }];
    const capacity = add({ projection: 'CourseCapacity', tags: { courseId: { tagType: 'CourseId', tagValue: 'c1' } }, given });
    const status = add({ projection: 'CourseStatus', tags: { courseId: { tagType: 'CourseId', tagValue: 'c1' } }, given });
    const stored = (k) => model()['projection-scenario-definitions'][k];
    eq(stored(capacity).then, 4, 'each holds its own projection\'s value');
    eq(stored(status).then, 'Existent', 'and nothing else\'s');
    // Which is what makes them answerable apart: one can drift alone.
    eq(sandbox.runProjectionScenario(model(), stored(capacity)).status, 'current', 'both current');
    eq(sandbox.runProjectionScenario(model(), stored(status)).status, 'current', 'to start with');
  });

  check('a scenario over a standalone projection lands on Projections', () => {
    const key = add({ projection: 'CourseNumbering', given: [] });
    eq(projectionScenariosFor(model(), 'CourseNumbering').map((e) => e.key).includes(key), true,
      'listed on the projection');
    sandbox.goToProjectionScenario(model(), key);
    eq(sandbox.state.view, 'projections', 'which nothing binds, so it opens there');
    eq(sandbox.state.projTab, 'checks', 'with the row open on its checks');
    eq(sandbox.state.projDraft.name, 'CourseNumbering', 'and that row is the projection it reads');
  });

  check('a scenario over a projection opens where the projection is edited', () => {
    const key = add({
      projection: 'CourseCapacity', tags: { courseId: { tagType: 'CourseId', tagValue: 'c1' } },
      given: [{ event: 'CourseDefined', data: { courseId: 'c1', capacity: 4 } }],
    });
    sandbox.goToProjectionScenario(model(), key);
    eq(sandbox.state.view, 'projections', 'a projection of its own, so the Projections page');
    eq(sandbox.state.projTab, 'checks', 'with the row open on its checks');
    sandbox.render();
  });

  check('a fresh scenario reads the projection by the tags it declares', () => {
    eq(sandbox.blankScenarioTags(model(), 'CourseCapacity'), { courseId: { tagType: 'CourseId', tagValue: '' } },
      'one blank per tag it declares');
    eq(sandbox.blankScenarioTags(model(), 'CourseNumbering'), {},
      'and none at all for an untagged one');
    eq(sandbox.blankScenarioArguments(model(), 'CourseCapacity'), {}, 'and no arguments for a declared fold');
  });

  check('copying a scenario leaves the row it was copied in open', () => {
    // `+ copy` is drawn inside an open ledger row. It used to go through
    // closeForms(), which folded that row away under the cursor – so the
    // button vanished mid-click and the focus on it went with it.
    const key = add({ projection: 'CourseNumbering', given: [] });
    sandbox.goToProjectionScenario(model(), key);
    eq(sandbox.state.projDraft && sandbox.state.projDraft.name, 'CourseNumbering', 'the row is open');
    const before = Object.keys(model()['projection-scenario-definitions']).length;

    sandbox.copyProjectionScenario(model(), key);

    eq(Object.keys(model()['projection-scenario-definitions']).length, before + 1, 'the copy is stored');
    eq(sandbox.state.projDraft && sandbox.state.projDraft.name, 'CourseNumbering',
      'and the row it was copied in is still open');
    eq(sandbox.state.projTab, 'checks', 'still on its checks');
    const draft = sandbox.state.projectionScenarioDraft;
    eq(!!draft && draft.key !== key, true, 'with the copy, not the original, open to tweak');
    sandbox.render();
    sandbox.state.projectionScenarioDraft = null;
    sandbox.state.projDraft = null;
  });

  check('a tag field holds the value, not the object holding it', () => {
    // `valueEditor` reads and writes exactly where it is pointed. Aimed
    // at the tag instead of its value it would read the whole object –
    // rendering "[object Object]" into the field, and writing a scalar
    // over the tag on the way back out.
    sandbox.startProjectionScenario(model(), { projection: 'CourseCapacity' });
    sandbox.state.projectionScenarioDraft.body.tags.courseId.tagValue = 'c1';
    const main = sandbox.document.createElement('div');
    sandbox.state.view = 'projections';
    sandbox.renderProjections(model(), main);

    const fields = findAll(main, (n) => n.tag === 'input' && n.className === 'vin');
    eq(fields.length, 1, 'one field, for the one tag it declares');
    eq(fields[0].value, 'c1', 'showing the identifier it was given');

    // And writing back lands on that tag's value alone.
    sandbox.setAtPath(sandbox.state.projectionScenarioDraft.body, ['tags', 'courseId', 'tagValue'], 'c2');
    eq(sandbox.state.projectionScenarioDraft.body.tags, { courseId: { tagType: 'CourseId', tagValue: 'c2' } },
      'the tag survives the write');
    sandbox.state.projectionScenarioDraft = null;
    sandbox.state.projDraft = null;
  });

  check('a watched projection asks for its tags the same way', () => {
    sandbox.state.watchDraft = { projection: 'CourseCapacity', tags: { courseId: { tagType: 'CourseId', tagValue: 'c1' } }, arguments: {} };
    const card = sandbox.watchProjectionAdder(model(), ['CourseCapacity', 'CourseNumbering']);
    const fields = findAll(card, (n) => n.tag === 'input' && n.className === 'vin');
    eq(fields.length, 1, 'one field');
    eq(fields[0].value, 'c1', 'holding the identifier, not the object around it');
    sandbox.state.watchDraft = null;
  });

  check('both pages render the checks tab', () => {
    store.set('dcb-playground:experimental', 'on');
    sandbox.startProjectionScenario(model(), { projection: 'CourseNumbering' });
    eq(sandbox.state.view, 'projections', 'started where the projection lives');
    sandbox.render();
    sandbox.startProjectionScenario(model(), { projection: 'CourseCapacity' });
    eq(sandbox.state.view, 'projections', 'and this one too');
    sandbox.render();
    sandbox.state.projectionScenarioDraft = null;
    sandbox.state.projDraft = null;
    sandbox.state.projTab = 'definition';
  });
}

// ---------------------------------------------------------------
// The ledger, and the groups on Projections: one component for every
// projection, a section per group, folded by default.
// ---------------------------------------------------------------
{
  const { id, model } = grouped('course-sequence');
  sandbox.setActiveModelId(id);
  const page = () => sandbox.document.createElement('div');
  const button = (root, label) => findAll(root, (n) => n.tag === 'button' && textOf(n) === label)[0];

  check('Projections lists the top-level projections, and each group folded under its heading', () => {
    sandbox.state.projDraft = null;
    sandbox.state.groupOpen = {};
    const main = page();
    sandbox.renderProjections(model(), main);
    const text = textOf(main);
    eq(text.includes('Course numbering'), true, 'a top-level one is listed');
    const head = findAll(main, (n) => n.attributes['data-key'] === 'group:Course')[0];
    eq(!!head, true, 'the group has a heading');
    eq(textOf(head).includes('📚') && textOf(head).includes('Course id') && textOf(head).includes('4 projections'), true,
      `its mark, its one tag and its size: ${textOf(head)}`);
    eq(head.attributes['aria-expanded'], 'false', 'folded by default');
    eq(text.includes('Subscription count'), false, 'and what it owns waits until it is unfolded');
  });

  check('unfolded, a group lists its projections by their local names, without a tag column', () => {
    sandbox.state.groupOpen = { Course: true };
    const main = page();
    sandbox.renderProjections(model(), main);
    const section = findAll(main, (n) => n.tag === 'section' && /\bpgroup\b/.test(n.className || ''))[0];
    const text = textOf(section);
    eq(text.includes('Subscription count') && text.includes('Capacity'), true, `named locally: ${text}`);
    eq(text.includes('Course capacity'), false, 'not by the name it had at the top level');
    eq(text.includes('tagged by'), false, 'the heading already said what they are kept per');
    eq(!!button(section, '+ projection'), true, 'and it has an adder of its own');
    sandbox.state.groupOpen = {};
  });

  check('the two ledgers differ by exactly one column', () => {
    const free = sandbox.projectionLedger(model(), {
      owner: null, nameHead: 'projection', entries: [], add: null,
    });
    const owned = sandbox.projectionLedger(model(), {
      owner: 'Course', nameHead: 'projection', entries: [], add: null,
    });
    eq(textOf(free.children[0]), 'projectiontagged byholdsstarts at', 'the top level says what each is tagged by');
    eq(textOf(owned.children[0]), 'projectionholdsstarts at', 'a group does not, because its heading has');
  });

  check('a row says the four things that differ, and nothing else', () => {
    sandbox.state.projDraft = null;
    const ledger = sandbox.projectionLedger(model(), {
      owner: 'Course', nameHead: 'projection', add: null,
      entries: [{ projection: 'Course.capacity', label: 'Capacity' }],
    });
    const text = textOf(ledger);
    eq(text.includes('Capacity'), true, 'the projection');
    eq(text.includes('Integer'), true, 'what it holds');
    eq(text.includes('0'), true, 'and where it starts');
    eq(/moved by|read by|Course defined/.test(text), false,
      'who moves it and who reads it wait until the row is opened');
  });

  check('opening a grouped row opens its editor on the projection it amounts to', () => {
    sandbox.state.projDraft = null;
    sandbox.toggleProjectionRow(model(), 'Course.capacity');
    eq(sandbox.state.projDraft.name, 'Course.capacity', 'the row being edited is the row that is open');
    eq(sandbox.state.projDraft.body.valueType, 'integer', 'holding the projection body');
    eq(sandbox.state.projDraft.body.tags, [{ name: 'courseId', tagType: 'CourseId' }], 'tagged by its group');
    sandbox.toggleProjectionRow(model(), 'Course.capacity');
    eq(sandbox.state.projDraft, null, 'and clicking it again folds it shut');
  });

  check('a grouped projection\'s page says its qualified name, and shows its tag fixed', () => {
    sandbox.goToProjection('Course.capacity');
    eq(sandbox.state.view, 'projections', 'it opens where every projection opens');
    eq(sandbox.state.groupOpen.Course, true, 'with its group unfolded for it');
    const main = page();
    sandbox.renderProjections(model(), main);
    const foot = findAll(main, (n) => /\bpfoot\b/.test(n.className || ''))[0];
    eq(textOf(foot).includes('Course.capacity'), true, `the name it is read by: ${textOf(foot)}`);
    eq(!!button(foot, 'Move out of group'), true, 'a way out of the group');
    eq(!!button(foot, 'Move into group…'), false, 'and none into another');
    const partition = findAll(main, (n) => n.tag === 'section' && /psection/.test(n.className || '')
      && textOf(n).startsWith('partition'))[0];
    eq(findAll(partition, (n) => n.tag === 'button' && textOf(n) === '+ parameter').length, 0,
      'no tag to add – the group\'s is the one');
    eq(textOf(partition).includes('Course id'), true, 'shown, not offered');
    sandbox.state.projDraft = null;
  });

  check('an edit to a grouped projection autosaves into its group', () => {
    sandbox.toggleProjectionRow(model(), 'Course.capacity');
    sandbox.state.projDraft.body.initialValue = 5;
    sandbox.autoSaveProjectionDraft();
    const inner = model()['group-definitions'].Course.projections.find((p) => p.name === 'capacity');
    eq(inner.initialValue, 5, 'the group holds the change');
    eq('tags' in inner, false, 'and no tag of its own');
    const before = sandbox.projectState()[id];
    sandbox.autoSaveProjectionDraft();
    eq(sandbox.projectState()[id] === before, true, 'an unchanged draft is not stored again');
    sandbox.state.projDraft = null;
  });

  check('renaming a grouped projection renames its local name', () => {
    sandbox.toggleProjectionRow(model(), 'Course.capacity');
    sandbox.startRenameInRow(() => { sandbox.state.renamingProjection = 'Course.capacity'; });
    const main = page();
    sandbox.renderProjections(model(), main);
    const input = findAll(main, (n) => n.tag === 'input' && n.value === 'Capacity')[0];
    eq(!!input, true, 'the field holds the local name');
    input.oninput({ target: { value: 'seat limit' } });
    input.onkeydown({ key: 'Enter', preventDefault() {} });
    eq(!!projectState()[id]['group-definitions'].Course.projections.find((p) => p.name === 'seatLimit'), true,
      'spelled lowerCamel, inside the group');
    eq(sandbox.state.projDraft && sandbox.state.projDraft.name, 'Course.seatLimit', 'and the row follows it');
    sandbox.renameDefinition('projection-definition', id, 'Course.seatLimit', 'capacity');
    sandbox.state.projDraft = null;
  });

  check('a projection knows who reads it, by name or through a group', () => {
    eq(projectionReaders(model(), 'CourseNumbering'), ['DefineCourse'], 'read directly by name');
    eq(projectionReaders(model(), 'Course.capacity'), ['SubscribeStudentToCourse'], 'and by its qualified name');
    const before = lists(model()['command-definitions'].SubscribeStudentToCourse);
    // Moving it in said its reads through an alias; put one back in place.
    const subscribe = lists(model()['command-definitions'].SubscribeStudentToCourse);
    let rewrote = false;
    sandbox.forEachCommandOperand(subscribe, (operand) => {
      if (sandbox.operandSource(operand) === 'alias-property' && operand.property === 'capacity' && !rewrote) {
        const binding = subscribe.boundary.find((b) => b.alias === operand.alias);
        for (const key of Object.keys(operand)) delete operand[key];
        Object.assign(operand, { projection: 'Course.capacity', tags: binding.tags });
        rewrote = true;
      }
    });
    eq(rewrote, true, 'the fixture read it through an alias');
    subscribe.boundary = subscribe.boundary.filter((b) => !b.group);
    updateDefinition('command-definition', id, 'SubscribeStudentToCourse', subscribe);
    eq(projectionReaders(model(), 'Course.capacity'), ['SubscribeStudentToCourse'], 'as a read in place');
    updateDefinition('command-definition', id, 'SubscribeStudentToCourse', sandbox.deepClone(before));
    eq(projectionReaders(model(), 'Course.capacity'), ['SubscribeStudentToCourse'], 'or as a group alias\'s member');
  });
}

// ---------------------------------------------------------------
// Making groups, and moving projections in and out of them.
// ---------------------------------------------------------------
{
  const { id, model } = build('course-simple');
  sandbox.setActiveModelId(id);
  const page = () => sandbox.document.createElement('div');
  const button = (root, label) => findAll(root, (n) => n.tag === 'button' && textOf(n) === label)[0];
  const typeInto = (root, placeholder, value) => {
    const input = findAll(root, (n) => n.tag === 'input' && n.attributes.placeholder === placeholder)[0];
    if (!input) throw new Error(`no field "${placeholder}"`);
    input.oninput({ target: { value } });
  };

  check('the name a group is offered under is read off its tag type', () => {
    eq(sandbox.suggestGroupName('CourseId'), 'Course', 'CourseId → Course');
    eq(sandbox.suggestGroupName('OrderKey'), 'Order', 'a key too');
    eq(sandbox.suggestGroupName('Isbn'), 'Isbn', 'and a type that names no identifier stays as it is');
  });

  check('the + group form offers the tags the model already reads by', () => {
    const tags = sandbox.groupTagChoices(model()).map((t) => t.name + ':' + t.tagType);
    eq(tags.includes('courseId:CourseId') && tags.includes('studentId:StudentId'), true, tags.join(', '));
    eq(new Set(tags).size, tags.length, 'each once');
  });

  check('+ group makes an empty group and shows it open', () => {
    sandbox.closeForms();
    const main = page();
    sandbox.renderProjections(model(), main);
    button(main, '+ group').onclick();
    eq(!!sandbox.state.newGroup, true, 'the form is open');
    const form = page();
    sandbox.renderProjections(model(), form);
    typeInto(form, 'group name', 'Student');
    const tag = findAll(form, (n) => n.tag === 'select')[0];
    tag.onchange({ target: { value: 'studentId:StudentId' } });
    const again = page();
    sandbox.renderProjections(model(), again);
    typeInto(again, 'icon', '🎓');
    button(again, 'Create').onclick();
    const group = model()['group-definitions'].Student;
    eq(group, { icon: '🎓', tag: { name: 'studentId', tagType: 'StudentId' }, projections: [] }, 'stored as asked');
    eq(sandbox.state.newGroup, null, 'the form is gone');
    eq(sandbox.state.groupOpen.Student, true, 'and the new group is shown open');
  });

  check('a new tag can be named in the form, its type with it', () => {
    sandbox.state.newGroup = sandbox.newGroupDraft(model());
    sandbox.state.newGroup.tag = ' new';   // `NEW`, the picker's "+ New tag…" row
    const form = sandbox.newGroupForm(model());
    typeInto(form, 'group name', 'Room');
    typeInto(form, 'tag name, e.g. courseId', 'roomId');
    typeInto(form, 'tag type, e.g. CourseId', 'RoomId');
    button(form, 'Create').onclick();
    eq(model()['group-definitions'].Room.tag, { name: 'roomId', tagType: 'RoomId' }, 'the tag it was given');
    eq(model()['custom-type-definitions'].RoomId.isTag, true, 'and its type made a tag type');
    sandbox.removeDefinition('group-definition', id, 'Room');
  });

  check('a group\'s own + projection makes a projection inside it, with no tag step', () => {
    sandbox.closeForms();
    sandbox.state.groupOpen = { Student: true };
    sandbox.state.groupProjection = 'Student';
    const main = page();
    sandbox.renderProjections(model(), main);
    const form = findAll(main, (n) => /\binline-form\b/.test(n.className || '')
      && textOf(n).includes('New projection in Student'))[0];
    eq(!!form, true, 'the form says where it lands');
    typeInto(form, 'projection name', 'credits');
    button(form, 'Create').onclick();
    const inner = model()['group-definitions'].Student.projections.map((p) => p.name);
    eq(inner, ['credits'], 'made inside the group, under a local name');
    eq(sandbox.state.projDraft && sandbox.state.projDraft.name, 'Student.credits', 'and opened in its row');
    eq(sandbox.projectionWizardSteps(sandbox.state.projWizard, sandbox.state.projDraft.body, { groupName: 'Student' })
      .steps.some((step) => step.key === 'partition'), false, 'whose wizard asks no partition');
    sandbox.removeDefinition('projection-definition', id, 'Student.credits');
    sandbox.closeForms();
    sandbox.state.projWizard = null;
  });

  check('Move into group is offered to a projection whose one tag a group is read by', () => {
    sandbox.toggleProjectionRow(model(), 'StudentExists');
    const main = page();
    sandbox.renderProjections(model(), main);
    const foot = findAll(main, (n) => /\bpfoot\b/.test(n.className || ''))[0];
    eq(!!button(foot, 'Move into group…'), true, 'offered on the row');
    eq(!!button(foot, 'Move out of group'), false, 'and not the way out');
    button(foot, 'Move into group…').onclick();
    const choices = sandbox.projectionMoveChoices(model(), 'StudentExists');
    eq(!!button(choices, '🎓Student'), true, `the accepting group: ${textOf(choices)}`);
    eq(!!button(choices, 'New group…'), true, 'and a new one');
    eq(sandbox.groupsAccepting(model(), 'CourseCapacity'), [], 'one tagged by another type is not offered Student');
    button(choices, '🎓Student').onclick();
    eq('StudentExists' in model()['projection-definitions'], false, 'moved out of the top level');
    eq(model()['group-definitions'].Student.projections.map((p) => p.name), ['exists'], 'into the group, named locally');
    eq(sandbox.state.projDraft && sandbox.state.projDraft.name, 'Student.exists', 'the row follows it');
    const register = JSON.stringify(model()['command-definitions'].RegisterStudent);
    eq(register.includes('"group":"Student"') && register.includes('"property":"exists"'), true,
      'and every read of it moved with it, through an alias of the group');
  });

  check('Move out of group is the way back', () => {
    sandbox.moveOutOfGroup(model(), 'Student.exists');
    eq('StudentExists' in model()['projection-definitions'], true, 'top-level again, under its old name');
    eq(model()['group-definitions'].Student.projections, [], 'the group empty');
    eq(sandbox.state.projDraft && sandbox.state.projDraft.name, 'StudentExists', 'the row open on it');
    eq(JSON.stringify(model()['command-definitions'].RegisterStudent).includes('"StudentExists"'), true,
      'and its reads moved back');
    sandbox.state.projDraft = null;
  });

  check('New group… makes a group for the projection, named off its tag, and moves it in', () => {
    sandbox.toggleProjectionRow(model(), 'CourseCapacity');
    sandbox.state.moveIntoGroup = 'CourseCapacity';
    const choices = sandbox.projectionMoveChoices(model(), 'CourseCapacity');
    eq(textOf(choices).includes('No group is read by Course id yet'), true, textOf(choices));
    // What the page shows is what the last repaint saw – a row put back
    // after it is not on screen.
    let paintedOpen;
    const realRender = sandbox.render;
    sandbox.render = () => { paintedOpen = sandbox.state.projDraft && sandbox.state.projDraft.name; };
    try { button(choices, 'New group…').onclick(); } finally { sandbox.render = realRender; }
    eq(paintedOpen, 'CourseCapacity', 'the row the form is drawn in is still open when the page repaints');
    eq(sandbox.state.newGroup.name, 'Course', 'the name suggested from the tag type');
    eq(sandbox.state.newGroup.fixedTag, { name: 'courseId', tagType: 'CourseId' }, 'the tag prefilled');
    eq(sandbox.state.newGroup.move, 'CourseCapacity', 'for this projection');
    // Through a repaint, as the page shows it: the row the form is
    // drawn in must have survived the click.
    eq(sandbox.state.projDraft && sandbox.state.projDraft.name, 'CourseCapacity', 'the row still open');
    const shown = page();
    sandbox.renderProjections(model(), shown);
    eq(findAll(shown, (n) => /\bnew-group\b/.test(n.className || '')).length, 1, 'the form on the page');
    const form = sandbox.projectionMoveChoices(model(), 'CourseCapacity');
    eq(findAll(form, (n) => n.tag === 'select').length, 0, 'the tag is the projection\'s, not a choice');
    button(form, 'Create and move').onclick();
    eq(model()['group-definitions'].Course.projections.map((p) => p.name), ['capacity'], 'made, and moved in');
    eq(sandbox.state.projDraft && sandbox.state.projDraft.name, 'Course.capacity', 'its row open');
    eq(sandbox.state.groupOpen.Course, true, 'in its group, shown open');
  });

  check('a read of a grouped projection is the group, then the member, with the group\'s mark', () => {
    sandbox.updateDefinition('group-definition', id, 'Course', { ...model()['group-definitions'].Course, icon: '📚' });
    const read = { projection: 'Course.capacity', tags: { courseId: { parameterName: 'courseId' } } };
    eq(sandbox.operandWords(read), 'Course (course id) · capacity', 'in words');
    const ref = sandbox.projectionReadRef(read);
    eq(textOf(ref), '📚Course (course id) · capacity', 'and on the page');
    eq(sandbox.operandWords({ alias: 'course', property: 'seatsOn', arguments: { slot: { parameterName: 'slot' } } }),
      'course · seats on (slot = slot)', 'a member read gives its own arguments');
    eq(sandbox.readable('Course.subscriptionCount'), 'Course · subscription count', 'a qualified name, read');
    const chip = sandbox.projectionRef(model(), 'Course.capacity');
    eq(textOf(chip), '📚Course · capacity', 'a reference to it wears the group\'s mark');
  });

  check('a rule may start from a group, and reads one of its members', () => {
    sandbox.state.view = 'slice';
    sandbox.state.slice = 'ChangeCourseCapacity';
    const slice = sandbox.sliceOf(model(), 'ChangeCourseCapacity');
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '', target: 'group:Course' };
    const editor = sandbox.ruleEditor(model(), slice, null);
    const options = findAll(editor, (n) => n.tag === 'option').map((n) => n.value);
    eq(options.includes('group:Course'), true, 'the group is on offer');
    eq(options.includes('projection:Course.capacity'), false, 'its projection is read through it, not beside it');
    eq(options.includes(JSON.stringify({ alias: 'course', property: 'capacity' })), true,
      `and its members are the values: ${options.join(' | ')}`);
    const pending = sandbox.pendingBinding(model(), slice, sandbox.state.ruleDraft);
    eq(pending, { alias: 'course', group: 'Course', tags: { courseId: { parameterName: 'courseId' } } },
      'the read it brings is a group alias, tagged by what the command was given');
    sandbox.state.ruleDraft = null;
  });
}

// ---------------------------------------------------------------
// A group heading's own actions, and a command's inline projection
// going into a group the model already has – never a new one.
// ---------------------------------------------------------------
{
  const { id, model } = grouped('course-simple');
  sandbox.setActiveModelId(id);
  const page = () => sandbox.document.createElement('div');
  const button = (root, label) => findAll(root, (n) => n.tag === 'button' && textOf(n) === label)[0];
  const heading = (open) => {
    sandbox.closeForms();
    sandbox.state.groupOpen = open ? { Course: true } : {};
    const main = page();
    sandbox.renderProjections(model(), main);
    return findAll(main, (n) => n.attributes['data-key'] === 'group:Course')[0];
  };

  check('a folded heading is only the way in; unfolded, it carries the group\'s actions', () => {
    const folded = heading(false);
    eq(['+ projection', 'Icon', 'Rename', 'Remove'].some((label) => button(folded, label)), false,
      'folded: no actions');
    folded.onclick({ target: { closest: () => null } });
    eq(sandbox.state.groupOpen.Course, true, 'a click on it unfolds it');
    const open = heading(true);
    eq(['+ projection', 'Icon', 'Rename', 'Remove'].every((label) => button(open, label)), true,
      `unfolded: ${textOf(open)}`);
    sandbox.state.groupOpen = {};
  });

  check('Rename on a group rewrites every read through it', () => {
    button(heading(true), 'Rename').onclick();
    eq(sandbox.state.renamingGroup, 'Course', 'the heading turns into the field');
    sandbox.renameDefinition('group-definition', id, 'Course', 'Class');
    eq(JSON.stringify(model()['command-definitions'].SubscribeStudentToCourse).includes('"Course.'), false,
      'no read names the old group');
    sandbox.renameDefinition('group-definition', id, 'Class', 'Course');
    sandbox.closeForms();
  });

  check('a command\'s new projection may land in an existing group, and is never asked to make one', () => {
    sandbox.state.view = 'slice';
    sandbox.state.slice = 'ChangeCourseCapacity';
    const frame = { kind: 'projection' };
    const form = sandbox.newProjectionQuestion(model(), frame, () => {});
    const picker = findAll(form, (n) => n.tag === 'select')[0];
    const values = findAll(picker, (n) => n.tag === 'option').map((n) => n.value);
    eq(values, ['', 'Course'], 'no group, or the one the model has – no "+ New group…"');
    picker.onchange({ target: { value: 'Course' } });
    eq(frame.group, 'Course', 'picked');
    eq(frame.draft.body.tags, [{ name: 'courseId', tagType: 'CourseId' }], 'and the draft takes its tag');
    sandbox.closeForms();
    sandbox.state.view = 'projections';
  });
}

// ---------------------------------------------------------------
// A 10.x file with entities loads converted, and says so.
// ---------------------------------------------------------------
check('importing an older model with entities says what became of them', () => {
  const { model } = build('course-simple');
  const envelope = JSON.parse(JSON.stringify(sandbox.buildShareEnvelope(model(), [])));
  envelope.$schema = 'https://dcb.events/schemas/model/v10.json';
  envelope.dcbModelVersion = '10.0';
  delete envelope.groupDefinitions;
  envelope.entityDefinitions = [{
    name: 'Student', properties: [{ name: 'exists', projection: 'StudentExists' }],
  }];
  const said = [];
  const realToast = sandbox.toast;
  sandbox.toast = (message, isError) => said.push([message, !!isError]);
  try {
    sandbox.finishImport(envelope);
  } finally {
    sandbox.toast = realToast;
  }
  const imported = sandbox.activeModel();
  eq(Object.keys(imported['group-definitions']), ['Student'], 'the entity became a group');
  eq(said.length, 1, 'said once');
  eq(/Read as 11.0 says it: Entity Student became the group Student\./.test(said[0][0]), true, said[0][0]);
  eq(said[0][1], false, 'as news, not as an error – nothing was lost');
});

// ---------------------------------------------------------------
// Models the previous version saved: in the models dialog, updated by a
// click – which first shows what an update loses, when it loses any.
// ---------------------------------------------------------------
check('the models dialog updates a model the previous version saved', () => {
  const key = 'dcb-playground:events:v23';
  const at = (id, type, data) => ({ type, data: { 'dcb-model-id': id, ...data } });
  const total = { tags: [], valueType: 'integer', isList: false, initialValue: 0, handlers: [] };
  sandbox.localStorage.setItem(key, JSON.stringify([
    at('plain', 'dcb-model-created', { name: 'Plain old' }),
    at('plain', 'projection-definition-added', { name: 'Total', body: total }),
    at('scripted', 'dcb-model-created', { name: 'Scripted old' }),
    at('scripted', 'projection-definition-added', { name: 'Total', body: { ...total, script: { initialState: 0 } } }),
  ]));
  const buttons = (label) => findAll(sandbox.modelsModal(), (n) => n.tag === 'button' && textOf(n) === label);
  try {
    eq(buttons('Update').length, 2, 'both offered');
    sandbox.askPreviousUpdate('plain');
    eq([sandbox.activeModelId(), sandbox.state.previousUpdate], ['plain', null], 'one click where nothing is lost');
    sandbox.askPreviousUpdate('scripted');
    eq([sandbox.activeModelId(), sandbox.state.previousUpdate], ['plain', 'scripted'], 'asked first where something is');
    eq(/Projection "Total" is scripted/.test(textOf(sandbox.modelsModal())), true, 'naming it');
    buttons('Update anyway')[0].onclick();
    eq([sandbox.activeModelId(), sandbox.state.previousUpdate], ['scripted', null], 'then updated');
    const dialog = textOf(sandbox.modelsModal());
    eq([/Originals of updated models \(2\)/.test(dialog), /Saved in the previous version/.test(dialog)], [true, false], 'the originals kept');
  } finally {
    sandbox.localStorage.removeItem(key);
  }
});

// ---------------------------------------------------------------
// A named field commits when the row is left. The button stays, but it
// is a convenience now, not the gate – `closeForms` rides every
// gesture that moves on, and a name is what makes a field real.
// ---------------------------------------------------------------
{
  const { id, model } = build(GROUPED);
  sandbox.setActiveModelId(id);

  const type = (adder, text) => {
    const input = findAll(adder, (n) => n.tag === 'input')[0];
    input.oninput({ target: { value: text } });
    return input;
  };

  check('a named field survives leaving the row without the button', () => {
    sandbox.state.slice = 'DefineCourse';
    const before = model()['command-definitions'].DefineCourse.properties.length;
    const adder = sandbox.propertyAdder(model(), {
      draftKey: 'in:DefineCourse',
      onAdd: (property) => updateDefinition('command-definition', id, 'DefineCourse', {
        ...model()['command-definitions'].DefineCourse,
        properties: [...model()['command-definitions'].DefineCourse.properties, property],
      }),
    });
    type(adder, 'starting week');
    sandbox.closeForms();
    const properties = model()['command-definitions'].DefineCourse.properties;
    eq(properties.length, before + 1, 'the field was added by leaving, not by a button');
    eq(properties[properties.length - 1].name, 'startingWeek', 'under the name that was typed');
  });

  check('an empty row is abandoned, not committed and not complained about', () => {
    const before = model()['command-definitions'].DefineCourse.properties.length;
    const adder = sandbox.propertyAdder(model(), {
      draftKey: 'in:DefineCourse', onAdd: () => { throw new Error('nothing to add'); },
    });
    type(adder, '   ');
    sandbox.closeForms();
    eq(model()['command-definitions'].DefineCourse.properties.length, before,
      'an unnamed row is "never mind"');
  });

  check('the button commits once, and leaving afterwards does not double it', () => {
    let added = 0;
    const adder = sandbox.propertyAdder(model(), {
      draftKey: 'x', onAdd: () => { added += 1; },
    });
    type(adder, 'seat count');
    // A select's own face is a <button> too (see `pick`); the one that
    // commits is the one with a handler.
    const button = findAll(adder, (n) => n.tag === 'button' && n.onclick)[0];
    button.onclick();
    sandbox.closeForms();
    eq(added, 1, 'one field, however many ways out were taken');
  });

  check('Escape discards the half-typed name so leaving cannot commit it', () => {
    let added = 0;
    const adder = sandbox.propertyAdder(model(), {
      draftKey: 'x', onAdd: () => { added += 1; },
    });
    const input = type(adder, 'oops');
    input.onkeydown({ key: 'Escape', preventDefault() {}, target: { value: 'oops', blur() {} } });
    sandbox.closeForms();
    eq(added, 0, 'Escape means never mind');
  });

  check('Escape from any control in the row discards, not just from the name field', () => {
    let added = 0;
    const adder = sandbox.propertyAdder(model(), {
      draftKey: 'x', onAdd: () => { added += 1; },
    });
    type(adder, 'oops');
    // The row-level handler – what fires when Escape lands on the type
    // select or a checkbox rather than the name input.
    adder.onkeydown({ key: 'Escape', target: { tagName: 'SELECT' } });
    sandbox.closeForms();
    eq(added, 0, 'backing out through the select commits nothing');
  });

  check('the draft lives in state, so an unrelated repaint keeps the typed text', () => {
    const first = sandbox.propertyAdder(model(), { draftKey: 'x', onAdd: () => {} });
    type(first, 'half a nam');
    const second = sandbox.propertyAdder(model(), { draftKey: 'x', onAdd: () => {} });
    const input = findAll(second, (n) => n.tag === 'input')[0];
    eq(input.value, 'half a nam', 'remounting the row does not eat the name');
    sandbox.state.fieldDraft = null;
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// A brand-new command reveals its steps as they are answered. The
// wizard is session state: nothing of it is written to the model, and
// every step it holds back is one click from being shown.
// ---------------------------------------------------------------
{
  const { id, model } = build(GROUPED);
  sandbox.setActiveModelId(id);

  const slice = () => sandbox.sliceOf(model(), 'CertifyCourse');

  check('creating a command starts its wizard at the first step', () => {
    sandbox.state.slice = null;
    sandbox.createCommand(model(), 'certify course');
    eq(!!model()['command-definitions'].CertifyCourse, true, 'the command exists');
    eq(sandbox.state.wizard, { slice: 'CertifyCourse', upto: 0 }, 'and its page starts at step one');
    eq((lists(model()['command-definitions'].CertifyCourse).publishes || []).map((p) => p.name),
      ['CourseCertified'], 'the success event exists from the start – the model requires one');
    eq(model()['event-definitions'].CourseCertified.properties, [],
      'but it is bare: its fields wait for the step that shows it');
  });

  check('the event takes the command properties when its step is revealed', () => {
    // Give it a payload, and a read the way the merged step would
    // produce one: with the rule that wanted it. A boundary written
    // without one would be pruned by this very write – nothing would
    // consult it – which is the whole point of the merge.
    updateDefinition('command-definition', id, 'CertifyCourse', {
      ...model()['command-definitions'].CertifyCourse,
      properties: [{ name: 'courseId', propertyType: 'CourseId', isOptional: false, isList: false }],
      boundary: [{ alias: 'course', group: 'Course', tags: { courseId: { parameterName: 'courseId' } } }],
      conditions: [{
        leftHandSide: { alias: 'course', property: 'status' },
        predicate: 'equals',
        rightHandSide: { enumMember: 'Existent' },
      }],
    });
    sandbox.advanceWizard(model(), slice());   // the merged decide step revealed
    eq(model()['event-definitions'].CourseCertified.properties, [],
      'nothing is copied while the event is still unrevealed');
    sandbox.advanceWizard(model(), slice());   // emits revealed – the default fires
    const event = model()['event-definitions'].CourseCertified;
    eq(event.properties.map((p) => p.name), ['courseId'],
      'the event now records what the command was given');
    const emission = lists(model()['command-definitions'].CertifyCourse).publishes[0];
    eq(emission.parameters, { courseId: { parameterName: 'courseId' } },
      'wired through unchanged, not merely declared');
    eq(sandbox.state.openEvent, 'CourseCertified', 'and its fields are on screen');
  });

  check('revealing the changes step ends the wizard with a proposal, not a write', () => {
    const status = () => sandbox.projectionsOf(model())['Course.status'];
    const handlersBefore = status().handlers.length;
    sandbox.advanceWizard(model(), slice());   // changes revealed – wizard over
    eq(sandbox.state.wizard, null, 'everything is on screen, so the page is just the page');
    eq(sandbox.state.adder, 'chg:CourseCertified', 'the change adder is open');
    eq(sandbox.state.changeDraft.target, JSON.stringify({ projection: 'Course.status' }),
      'proposing the read group\'s first projection');
    eq(sandbox.state.changeDraft.value, JSON.stringify({ enumMember: 'Existent' }),
      'set to the first member that is not where it starts');
    eq(status().handlers.length, handlersBefore,
      'and nothing was written – a proposal waits to be submitted');
    sandbox.state.adder = null;
    sandbox.state.changeDraft = null;
  });

  check('Enter on an empty input row is the wizard\'s Continue', () => {
    sandbox.createCommand(model(), 'retire course');
    sandbox.state.adder = 'in';
    const step = sandbox.stepTrigger(model(), sandbox.sliceOf(model(), 'RetireCourse'));
    const row = findAll(step, (n) => /\badder\b/.test(n.className || '') && n.onkeydown)[0];
    row.onkeydown({ key: 'Enter', preventDefault() {}, target: { tagName: 'INPUT' } });
    eq(sandbox.state.wizard, { slice: 'RetireCourse', upto: 1 },
      '"done with these" reveals the next step instead of jumping into a hidden one');
    sandbox.state.wizard = null;
    sandbox.closeForms();
  });

  check('an opened existing command shows every step at once', () => {
    // The gate is the wizard's slice matching; any other command – or
    // this one, once the wizard ended – renders whole.
    eq(sandbox.state.wizard, null, 'no wizard is running');
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// Inline creation continues the gesture it interrupted: the thing just
// made is the thing selected, and the command never leaves the screen.
// ---------------------------------------------------------------
{
  const { id, model } = build(GROUPED);
  sandbox.setActiveModelId(id);

  const drive = (form, text, buttonLabel) => {
    const input = findAll(form, (n) => n.tag === 'input')[0];
    input.oninput({ target: { value: text } });
    const button = findAll(form, (n) => n.tag === 'button' && textOf(n) === buttonLabel)[0];
    if (!button) throw new Error(`no "${buttonLabel}" button in the form`);
    button.onclick();
  };

  // Under the merge a read is never committed on its own: nothing
  // consults it, so the write path would prune it in the same append
  // that stored it. The row holds out for the whole rule.
  check('a rule row with a read but no rule commits nothing on leaving', () => {
    sandbox.state.slice = 'ChangeCourseCapacity';
    sandbox.state.adder = 'rule';
    const before = model()['command-definitions'].ChangeCourseCapacity.boundary.length;
    sandbox.state.ruleDraft = {
      predicate: 'equals', negate: false, left: '', right: '',
      target: 'group:Course', touched: true,
    };
    sandbox.stepDecision(model(), sandbox.sliceOf(model(), 'ChangeCourseCapacity'));
    sandbox.closeForms();
    eq(model()['command-definitions'].ChangeCourseCapacity.boundary.length, before,
      'no read landed, because no rule wanted one yet');
  });

  check('a projection created from inside a rule lands in the group it reads, and becomes the rule\'s subject', () => {
    sandbox.state.slice = 'DefineCourse';
    const draft = { predicate: 'equals', negate: false, left: '', right: '', target: 'alias:course' };
    sandbox.state.ruleDraft = draft;
    const editor = sandbox.ruleEditor(model(), sandbox.sliceOf(model(), 'DefineCourse'), null);
    const select = findAll(editor, (n) => n.tag === 'select'
      && findAll(n, (o) => o.tag === 'option' && textOf(o).includes('New projection in Course')).length)[0];
    if (!select) throw new Error('the value picker offers no new projection in the group');
    select.onchange({ target: { value: ' new' } });   // `NEW`
    const frame = sandbox.state.defFrames[sandbox.state.defFrames.length - 1];
    eq(frame && frame.group, 'Course', 'the modal makes it inside the group');
    sandbox.createProjectionFromName(model(), 'starting week', (name, body) => {
      frame.draft = { name, body };
      frame.onCreated(name);
    }, { group: frame.group });
    eq(!!model()['group-definitions'].Course.projections.find((p) => p.name === 'startingWeek'), true,
      'the projection exists, in the group');
    eq(draft.left, JSON.stringify({ alias: 'course', property: 'startingWeek' }),
      'and the rule is already about it, through the alias the command reads');
    sandbox.closeAllDefinitionModals();
    sandbox.closeForms();
    sandbox.state.projWizard = null;
  });

  check('a new event is born recording what the command was given', () => {
    sandbox.state.slice = 'SubscribeStudentToCourse';
    sandbox.state.newEmission = true;
    const step = sandbox.stepEmits(model(), sandbox.sliceOf(model(), 'SubscribeStudentToCourse'));
    drive(step, 'course waitlisted', 'Add');
    const event = model()['event-definitions'].CourseWaitlisted;
    eq(event.properties.map((p) => p.name), ['courseId', 'studentId'],
      'field for field from the payload');
    const emission = lists(model()['command-definitions'].SubscribeStudentToCourse).publishes
      .find((e) => e.name === 'CourseWaitlisted');
    eq(emission.parameters, {
      courseId: { parameterName: 'courseId' },
      studentId: { parameterName: 'studentId' },
    }, 'each wired through unchanged');
    sandbox.closeForms();
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// The leave-the-row rule for picker rows: touched and complete
// commits, untouched defaults are a proposal that leaving declines,
// and Escape discards whatever state the row was in.
// ---------------------------------------------------------------
{
  const { id, model } = build(GROUPED);
  sandbox.setActiveModelId(id);
  const LITERAL = ' literal';

  check('a touched, complete change row is recorded by leaving it', () => {
    sandbox.state.slice = 'DefineCourse';
    sandbox.state.adder = 'chg:CourseDefined';
    sandbox.state.changeDraft = {
      eventName: 'CourseDefined',
      target: JSON.stringify({ projection: 'Course.subscriptionCount' }),
      operation: 'set', value: LITERAL, valueText: '5',
      touched: true,
    };
    sandbox.stepChanges(model(), sandbox.sliceOf(model(), 'DefineCourse'));
    sandbox.closeForms();
    const handler = sandbox.projectionsOf(model())['Course.subscriptionCount'].handlers
      .find((x) => x.event === 'CourseDefined');
    eq(handler, { event: 'CourseDefined', operation: 'set', value: 5 },
      'the change landed without its button');
  });

  check('an untouched change row is a proposal, and leaving declines it', () => {
    sandbox.state.slice = 'DefineCourse';
    sandbox.state.adder = 'chg:CourseDefined';
    sandbox.state.changeDraft = null;
    // Painting the step plants the default draft – which is exactly
    // the shape the wizard proposes, and must not commit on its own.
    sandbox.stepChanges(model(), sandbox.sliceOf(model(), 'DefineCourse'));
    const before = JSON.stringify(model()['projection-definitions']);
    sandbox.closeForms();
    eq(JSON.stringify(model()['projection-definitions']), before,
      'walking away from untouched defaults writes nothing');
  });

  check('a touched, complete rule is added by leaving it', () => {
    sandbox.state.slice = 'DefineCourse';
    sandbox.state.adder = 'rule';
    const count = lists(model()['command-definitions'].DefineCourse).conditions.length;
    sandbox.state.ruleDraft = {
      predicate: 'equals', negate: true,
      left: JSON.stringify({ alias: 'course', property: 'status' }),
      right: JSON.stringify({ enumMember: 'Archived' }),
      rejection: 'Course was archived',
      touched: true,
    };
    sandbox.ruleEditor(model(), sandbox.sliceOf(model(), 'DefineCourse'), null);
    sandbox.closeForms();
    const conditions = lists(model()['command-definitions'].DefineCourse).conditions;
    eq(conditions.length, count + 1, 'the rule landed without its button');
    eq(conditions[conditions.length - 1], {
      leftHandSide: { alias: 'course', property: 'status' },
      predicate: 'equals',
      rightHandSide: { enumMember: 'Archived' },
      negate: true,
      rejection: 'Course was archived',
    }, 'exactly as picked');
  });

  check('a touched rule without its message is added by leaving it, refused with what it requires', () => {
    sandbox.state.slice = 'DefineCourse';
    sandbox.state.adder = 'rule';
    const shipped = lists(model()['command-definitions'].DefineCourse);
    const count = shipped.conditions.length;
    sandbox.state.ruleDraft = {
      predicate: 'equals', negate: true,
      left: JSON.stringify({ alias: 'course', property: 'status' }),
      right: JSON.stringify({ enumMember: 'Archived' }),
      rejection: '  ',
      target: 'alias:course',
      touched: true,
    };
    const editor = sandbox.ruleEditor(model(), sandbox.sliceOf(model(), 'DefineCourse'), null);
    const field = findAll(editor, (n) => n.tag === 'input' && /\brejection\b/.test(n.className || ''))[0];
    eq(field.attributes.placeholder, 'Course status must not be Archived', 'the message it would get, shown while empty');
    sandbox.closeForms();
    const conditions = lists(model()['command-definitions'].DefineCourse).conditions;
    eq(conditions.length, count + 1, 'added');
    eq(conditions[count].rejection, 'Course status must not be Archived', 'with the derived message');
    updateDefinition('command-definition', id, 'DefineCourse', shipped);
  });

  // The read half of the merged row narrows exactly as the old read
  // adder did – it is the same question, asked inside the rule that
  // wants the answer. The target picker is the row's first select, so
  // the tag or argument picker is its second.
  const readRow = (command, target) => {
    sandbox.state.slice = command;
    sandbox.state.adder = 'rule';
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '', target };
    const step = sandbox.stepDecision(model(), sandbox.sliceOf(model(), command));
    const select = findAll(step, (n) => n.tag === 'select')[1];
    return findAll(select, (n) => n.tag === 'option').map((n) => n.value);
  };

  check('a group\'s tag picker offers its tag type only, first match pre-picked', () => {
    const values = readRow('SubscribeStudentToCourse', 'group:Course');
    eq(values.includes(JSON.stringify({ parameterName: 'courseId' })), true,
      'the course id the payload carries is offered');
    eq(values.includes(JSON.stringify({ parameterName: 'studentId' })), false,
      'the student id beside it is not – wrong type');
    eq(sandbox.state.ruleDraft.newRead.tags.courseId, JSON.stringify({ parameterName: 'courseId' }),
      'and the matching value is already picked');
    sandbox.closeForms();
  });

  check('a list of the right type stays offered – that is the fan-out', () => {
    const values = readRow('SubscribeStudentToCourse', 'group:Student');
    eq(values.includes(JSON.stringify({ each: { alias: 'course', property: 'subscribedStudentIds' } })), true,
      'a StudentId list picks many students at once, each');
    eq(values.includes(JSON.stringify({ parameterName: 'courseId' })), false,
      'the course id is still the wrong type');
    sandbox.closeForms();
  });

  // What the first question offers is what this command could actually
  // reach. A grouped projection is read through its group – every
  // projection in this model is one.
  // The target picker is the first question's own select.
  const targetOptions = (command) => {
    sandbox.state.slice = command;
    sandbox.state.adder = 'rule';
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '' };
    const step = sandbox.stepDecision(model(), sandbox.sliceOf(model(), command));
    const select = findAll(step, (n) => n.tag === 'select')[0];
    return findAll(select, (n) => n.tag === 'option').map((n) => n.value);
  };

  check('the first question offers only what this command can reach', () => {
    const values = targetOptions('SubscribeStudentToCourse');
    eq(values.some((v) => v.startsWith('projection:')), false,
      'no grouped projection – course.capacity is read through the course');
    eq(values.filter((v) => v.startsWith('alias:')), ['alias:course', 'alias:student'],
      'the reads it already makes come first, by their alias');
    eq(values.includes('group:Course'), true, 'another Course');
    eq(values.includes('group:Student'), true, 'another Student');
    sandbox.closeForms();
  });

  check('with the flag off, groups are offered all the same', () => {
    store.set('dcb-playground:experimental', 'off');
    const values = targetOptions('SubscribeStudentToCourse');
    store.set('dcb-playground:experimental', 'on');
    eq(values.includes('group:Course') && values.includes('group:Student'), true,
      'a group is not experimental');
    eq(values.includes(' new'), false, 'and a rule never invents one');
    sandbox.closeForms();
  });

  check('Escape discards a touched row instead of committing it', () => {
    sandbox.state.slice = 'DefineCourse';
    sandbox.state.adder = 'chg:CourseDefined';
    sandbox.state.changeDraft = {
      eventName: 'CourseDefined',
      target: JSON.stringify(['Course', 'subscribedStudentIds']),
      operation: 'set', value: LITERAL, valueText: 'oops',
      touched: true,
    };
    sandbox.stepChanges(model(), sandbox.sliceOf(model(), 'DefineCourse'));
    const before = JSON.stringify(model()['projection-definitions']);
    // What the global Escape handler does, in order.
    sandbox.discardPendingEdits();
    sandbox.closeForms();
    eq(JSON.stringify(model()['projection-definitions']), before,
      '"never mind" is never the gesture that writes');
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// An open projection row saves itself, and stays open. The Checks
// badge reads the stored definition, so storing on change is what
// keeps it honest – and undo, not a Discard button, is the way back.
// ---------------------------------------------------------------
{
  const { id, model } = build('course-simple');
  sandbox.setActiveModelId(id);

  check('an edited definition is stored without a Save press, row still open', () => {
    sandbox.toggleProjectionRow(model(), 'CourseCapacity');
    sandbox.state.projDraft.body.initialValue = 7;
    sandbox.autoSaveProjectionDraft();
    eq(model()['projection-definitions'].CourseCapacity.initialValue, 7, 'stored');
    eq(sandbox.state.projDraft && sandbox.state.projDraft.name, 'CourseCapacity',
      'and the row did not fold away');
  });

  check('leaving the row flushes whatever the typing pause had not', () => {
    sandbox.state.projDraft.body.initialValue = 9;
    sandbox.closeForms();
    eq(model()['projection-definitions'].CourseCapacity.initialValue, 9,
      'the last edit went with the gesture that left');
    eq(sandbox.state.projDraft, null, 'closing is the separate gesture it always was');
  });

  check('a body the model once refused stores now, advisory-flagged until repaired', () => {
    sandbox.toggleProjectionRow(model(), 'CourseStatus');
    // An enum-valued projection whose initial value names no member –
    // stored as typed, reported rather than refused.
    sandbox.state.projDraft.body.initialValue = { enumMember: 'NoSuchMember' };
    sandbox.autoSaveProjectionDraft();
    eq(model()['projection-definitions'].CourseStatus.initialValue,
      { enumMember: 'NoSuchMember' }, 'stored as typed');
    eq(sandbox.modelAdvisories(model()).some(
      (a) => a.name === 'CourseStatus' && /NoSuchMember/.test(a.message)
    ), true, 'and reported as an advisory');
    // Repairing the draft clears the advisory.
    sandbox.state.projDraft.body.initialValue = { enumMember: 'Existent' };
    sandbox.autoSaveProjectionDraft();
    eq(model()['projection-definitions'].CourseStatus.initialValue,
      { enumMember: 'Existent' }, 'repaired');
    eq(sandbox.modelAdvisories(model()).some((a) => a.name === 'CourseStatus'), false,
      'nothing left to report');
    sandbox.state.projDraft = null;
  });

  check('"+ member" inside an open row keeps the row open, form shown', () => {
    sandbox.state.projDraft = null;
    sandbox.toggleProjectionRow(model(), 'CourseStatus');
    const chips = sandbox.enumMemberChips(model(), 'CourseStatus');
    const root = { children: chips };
    findAll(root, (n) => n.tag === 'button' && textOf(n) === '+ member')[0].onclick();
    eq(sandbox.state.projDraft && sandbox.state.projDraft.name, 'CourseStatus',
      'the hosting row survived the click');
    eq(sandbox.state.addingMember, { type: 'CourseStatus' }, 'and the member form is on');
    const after = { children: sandbox.enumMemberChips(model(), 'CourseStatus') };
    eq(findAll(after, (n) => /inline-form/.test(n.className || '')).length, 1,
      'so the form actually renders where the chips are');
    sandbox.closeForms();
  });

  check('renaming a member from inside the row keeps it open the same way', () => {
    sandbox.state.projDraft = null;
    sandbox.toggleProjectionRow(model(), 'CourseStatus');
    const chips = { children: sandbox.enumMemberChips(model(), 'CourseStatus') };
    findAll(chips, (n) => n.className === 'editable' && textOf(n) === 'Existent')[0].onclick();
    eq(sandbox.state.projDraft && sandbox.state.projDraft.name, 'CourseStatus',
      'the hosting row survived the click');
    eq(sandbox.state.editMember, { where: 'member:CourseStatus', name: 'Existent' },
      'and the rename form is on');
    sandbox.closeForms();
  });

  check('the foot offers no Save or Discard – saving is not a gesture any more', () => {
    sandbox.state.projDraft = null;
    sandbox.toggleProjectionRow(model(), 'CourseCapacity');
    sandbox.state.view = 'projections';
    const main = sandbox.document.createElement('div');
    sandbox.renderProjections(model(), main);
    eq(findAll(main, (n) => n.tag === 'button' && textOf(n) === 'Save').length, 0, 'no Save');
    eq(findAll(main, (n) => n.tag === 'button' && textOf(n) === 'Discard changes').length, 0,
      'no Discard');
    eq(textOf(main).includes('autosaved'), true, 'the foot says how it works instead');
    sandbox.state.projDraft = null;
    sandbox.state.view = 'slice';
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// The page states every DCB query where the thing that runs it
// lives: on each read card, attributed in the union, and – with the
// watched values in it – on a sandbox watch.
// ---------------------------------------------------------------
{
  const { id, model } = build(GROUPED);
  sandbox.setActiveModelId(id);
  store.set('dcb-playground:experimental', 'on');

  check('each read card carries a query popover, not a query line', () => {
    sandbox.state.slice = 'SubscribeStudentToCourse';
    const step = sandbox.stepDecision(model(), sandbox.sliceOf(model(), 'SubscribeStudentToCourse'));
    const panels = findAll(step, (n) => /\bqpanel\b/.test(n.className || '')).map(textOf);
    eq(panels.length, 2, 'one per read');
    eq(panels[0].includes('CourseId:{courseId}') && panels[0].includes('CourseDefined'),
      true, 'the course read: its tag and the events its read properties fold');
    eq(panels[1].includes('StudentId:{studentId}') && panels[1].includes('StudentRegistered'),
      true, 'the student read likewise');
  });

  check('clicking the glyph pins the popover; Escape state clears it', () => {
    sandbox.state.slice = 'SubscribeStudentToCourse';
    const step = sandbox.stepDecision(model(), sandbox.sliceOf(model(), 'SubscribeStudentToCourse'));
    const button = findAll(step, (n) => /\bqbtn\b/.test(n.className || ''))[0];
    button.onclick({ stopPropagation() {} });
    eq(sandbox.state.queryPop, 'read:course', 'pinned under its own key');
    const again = sandbox.stepDecision(model(), sandbox.sliceOf(model(), 'SubscribeStudentToCourse'));
    eq(findAll(again, (n) => /\bqpop on\b/.test(n.className || '')).length, 1,
      'and the pin survives the repaint');
    sandbox.state.queryPop = null;
  });

  check('the consistency step shows its one query open: a box, items ORed, each naming its reads', () => {
    const slice = sandbox.sliceOf(model(), 'SubscribeStudentToCourse');
    const step = sandbox.stepConsistency(model(), slice);
    const boxes = findAll(step, (n) => /\bdq-box\b/.test(n.className || ''));
    eq(boxes.length, 1, 'one box – one call to the store');
    const text = textOf(boxes[0]);
    eq(text.includes('1 call · 2 items, ORed'), true, 'it says what it is');
    eq(text.includes('from') && text.includes('course') && text.includes('student'), true, 'each item names the reads behind it');
    eq(findAll(boxes[0], (n) => /\bdq-or\b/.test(n.className || '')).length, 1, 'ORed between its two items');
    eq(text.includes('query 1'), false, 'not numbered – this boundary is one query');
    eq(textOf(step).includes('failIfEventsMatch') && textOf(step).includes('the last position read'), true,
      'the append condition, in the specification\'s words');
    eq(textOf(step).includes('reads 6 types, 2 tags'), true, 'under the summary');
    store.set('dcb-playground:query-view', 'json');
    try {
      const asJson = sandbox.stepConsistency(model(), slice);
      const pre = findAll(asJson, (n) => n.tag === 'pre')[0];
      const json = textOf(pre);
      eq(json.includes('"items"') && json.includes('"CourseId:{courseId}"'), true, 'and as JSON, in the specification\'s shape');
      eq(json.includes('failIfEventsMatch'), false, 'the queries only – the condition would repeat their items');
      eq(textOf(asJson).includes('failIfEventsMatch'), true, 'it stays in words beside them');
      eq(findAll(pre, (n) => n.className === 'jk').length > 0, true, 'coloured: its keys apart');
    } finally {
      store.delete('dcb-playground:query-view');
    }
  });

  check('a watched projection shows the query it actually runs', () => {
    const watch = sandbox.projectionWatch('Course.capacity', { courseId: { tagType: 'CourseId', tagValue: 'c1' } });
    eq(textOf(sandbox.projectionWatchCard(model(), watch)).includes('tagged CourseId("c1")'), true,
      'said in the spelling the code uses');
    sandbox.state.queryPop = 'watch:' + sandbox.watchKey(watch);
    try {
      const card = sandbox.projectionWatchCard(model(), watch);
      const text = textOf(card);
      eq(text.includes('CourseId:c1'), true, 'the concrete tag, not a placeholder');
      eq(text.includes('CourseDefined'), true, 'and the events the fold handles');
      const trace = [];
      sandbox.projectFromStore(model(), sandbox.memoryStore([]), 'Course.capacity', { courseId: 'c1' }, { trace });
      eq(findAll(card, (n) => /\bdq-box\b/.test(n.className || '')).length, trace.filter((t) => t.call === 'read').length,
        'a box for every read the fold makes of the store');
    } finally {
      sandbox.state.queryPop = null;
    }
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// A handler mid-edit – event picked, value not yet – is a row still
// being filled in, not a handler. Autosave stores every intermediate
// state, so the intermediate states have to be well-formed: the one
// between the two picks used to be stored valueless and the command
// page read its effect as "undefined".
// ---------------------------------------------------------------
{
  const { id, model } = build(GROUPED);
  sandbox.setActiveModelId(id);

  check('a half-picked handler is not stored, and the finished one is', () => {
    // Created the way the user does: in Course, so the command page
    // has a reason to speak about it below.
    sandbox.addGroupProjection(id, 'Course', 'startingWeek',
      { valueType: 'integer', isList: false, initialValue: 0, handlers: [] });
    sandbox.toggleProjectionRow(model(), 'Course.startingWeek');
    const draft = sandbox.state.projDraft.body;
    // The editor's order of events: the event is picked first, the
    // value after – and the autosave between the two picks.
    draft.handlers.push({ event: 'CourseDefined', operation: 'set', value: '', valueText: '' });
    sandbox.autoSaveProjectionDraft();
    const stored = () => sandbox.projectionsOf(model())['Course.startingWeek'].handlers;
    eq(stored(), [], 'nothing stored while the row is half-way');
    eq(draft.handlers.length, 1, 'but the row is still on screen being edited');
    draft.handlers[0].value = JSON.stringify({ eventProperty: 'capacity' });
    sandbox.autoSaveProjectionDraft();
    eq(stored(),
      [{ event: 'CourseDefined', operation: 'set', value: { eventProperty: 'capacity' } }],
      'and the whole handler lands the moment it is whole');
    sandbox.state.projDraft = null;
  });

  check('the command page speaks the effect, never "undefined"', () => {
    sandbox.state.slice = 'DefineCourse';
    const step = sandbox.stepChanges(model(), sandbox.sliceOf(model(), 'DefineCourse'));
    const text = textOf(step);
    eq(text.includes('undefined'), false, 'no effect reads as undefined');
    eq(text.includes('Starting week') || text.includes('starting week'), true,
      'the fresh property is among what Course defined changes');
  });

  check('a valueless handler stores, and the advisory says what is missing', () => {
    updateDefinition('projection-definition', id, 'Course.startingWeek', {
      valueType: 'integer', isList: false, initialValue: 0,
      handlers: [{ event: 'CourseDefined', operation: 'set' }],
    });
    eq(sandbox.modelAdvisories(model()).some(
      (a) => a.name === 'Course.startingWeek'
        && /says what it does but not what value it takes/.test(a.message)
    ), true, 'undefined is not a literal, whatever operandSource thinks');
  });

  sandbox.clearActiveModelId();
}

// A chained boundary cannot be one query – a later trip's tags are
// answers from an earlier one – so the combined view is one query per
// trip. Its own block, because `build` starts a fresh store.
{
  const { id, model } = build('course-schedules');
  sandbox.setActiveModelId(id);
  store.set('dcb-playground:experimental', 'on');

  check('a chained boundary is one box per call, after head', () => {
    sandbox.state.slice = 'RescheduleCourse';
    const step = sandbox.stepConsistency(model(), sandbox.sliceOf(model(), 'RescheduleCourse'));
    const boxes = findAll(step, (n) => /\bdq-box\b/.test(n.className || ''));
    eq(boxes.map((box) => textOf(box).includes(`call ${boxes.indexOf(box) + 1} of 3`)), [true, true, true],
      'three calls, because each one\'s tags are answers from the ones before');
    const text = textOf(step);
    eq(text.includes('head') && text.includes('the items of queries 1–3, as one query'), true,
      'taken after head, and the append condition is all of them');
    eq(/reads \d+ types, \d+ tags, in 3 queries/.test(text), true, 'and the summary says so');
  });

  store.set('dcb-playground:experimental', 'on');
  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// The lenient regime's other half: a model full of what validation
// used to refuse – dangling references of every kind, unidiomatic
// names – must still *render*, on every page, and still say what is
// wrong through `problems`. This is the stress test that keeps the
// interface honest about what the write path now lets in.
// ---------------------------------------------------------------
{
  const { id, model } = build(GROUPED);
  sandbox.setActiveModelId(id);

  check('a model full of dangling references still renders every page', () => {
    // Every class of representable defect, injected through the same
    // command functions any editor or agent would use.
    sandbox.removeDefinition('projection-definition', id, 'Course.capacity');
    sandbox.removeDefinition('event-definition', id, 'CourseDefined');
    sandbox.removeDefinition('group-definition', id, 'Student');
    addTaggedEvent(id, 'weird_thing', { properties: [] });
    updateDefinition('command-definition', id, 'DefineCourse', {
      properties: [{ name: 'courseId', propertyType: 'NoSuchType', isOptional: false, isList: false }],
      boundary: [{ alias: 'ghost', group: 'NoSuchGroup', tags: { courseId: { parameterName: 'courseId' } } }],
      conditions: [{ leftHandSide: { alias: 'ghost', property: 'gone' }, predicate: 'equals',
        rightHandSide: { enumMember: 'Never' } }],
      publishes: [{ name: 'NoSuchEvent', parameters: {} }],
    });

    const current = model();
    eq(sandbox.modelAdvisories(current).length > 0, true, 'the defects are all reported');

    // Every view, the way `render` reaches them.
    const paint = (fn) => {
      const main = sandbox.document.createElement('div');
      fn(current, main);
      return textOf(main);
    };
    paint(sandbox.renderEvents);
    paint(sandbox.renderProjections);
    paint(sandbox.renderCustomTypes);
    sandbox.state.groupOpen = { Course: true };
    paint(sandbox.renderProjections);
    sandbox.state.groupOpen = {};

    // The slice view of the broken command, step by step, with the
    // flag both ways.
    sandbox.state.slice = 'DefineCourse';
    for (const flag of ['off', 'on']) {
      store.set('dcb-playground:experimental', flag);
      const slice = sandbox.sliceOf(current, 'DefineCourse');
      textOf(sandbox.stepTrigger(current, slice));
      textOf(sandbox.stepDecision(current, slice));
      textOf(sandbox.stepChanges(current, slice));
      textOf(sandbox.stepConsistency(current, slice));
    }
    paint(sandbox.renderCoupling);
    paint(sandbox.renderRuleMap);
    store.set('dcb-playground:experimental', 'on');

    // And the problems list still stands behind all of it.
    eq(sandbox.problems(current).length > 0, true, 'problems lists the fallout');
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// A command with branches (11.0): every page shows them, and an edit
// on the page never flattens or drops one.
// ---------------------------------------------------------------
{
  const { id, model } = build('course-simple');
  sandbox.setActiveModelId(id);
  const course = { projection: 'CourseStatus', tags: { courseId: { parameterName: 'courseId' } } };
  const branch = {
    branches: [
      { condition: { any: [
        { leftHandSide: course, predicate: 'equals', rightHandSide: { enumMember: 'Archived' } },
        { leftHandSide: course, predicate: 'equals', rightHandSide: { enumMember: 'NonExistent' } },
      ] }, steps: [{ reject: 'Course is gone' }] },
    ],
    otherwise: [{ name: 'CourseArchived', parameters: { courseId: { parameterName: 'courseId' } } }],
  };
  sandbox.updateDefinition('command-definition', id, 'ArchiveCourse', {
    ...model()['command-definitions'].ArchiveCourse,
    steps: [{ condition: { leftHandSide: { parameterName: 'courseId' }, predicate: 'isNotEmpty' }, rejection: 'No course' }, branch],
  });

  check('a branch shows on the command page, the rule map and the overview, editable in place', () => {
    const current = model();
    sandbox.state.slice = 'ArchiveCourse';
    const slice = sandbox.sliceOf(current, 'ArchiveCourse');
    eq([slice.rules.length, slice.branches.length, slice.emits.length, slice.allEmits.length], [1, 1, 0, 1],
      'one rule and one branch on top, its emission inside');
    const decision = textOf(sandbox.stepDecision(current, slice));
    eq(decision.includes('Branch – the first arm that holds runs'), true, decision);
    eq(decision.includes('Course is gone') && !decision.includes('Edit in code'), true, 'its reject, edited in place: ' + decision);
    eq(/if .*Archived.*or .*Non existent|or /.test(decision), true, 'its condition joined with or');
    eq(['+ or', '+ else if', '+ reject', '+ require', '+ if', '+ branch'].every((label) => decision.includes(label)), true,
      'what may be added: ' + decision);
    const append = textOf(sandbox.stepEmits(current, slice));
    eq(append.includes('in branches') && append.includes('Course archived'), true,
      'the append step names what the branches record, not "–": ' + append);
    const paint = (fn) => { const main = sandbox.document.createElement('div'); fn(current, main); return textOf(main); };
    const map = paint(sandbox.renderRuleMap);
    eq(map.includes('else → emit'), true, 'the rule map says each arm');
    paint(sandbox.renderCoupling);
    eq(sandbox.problems(current).some((p) => p.what === 'Archive course' && /records nothing/.test(p.why)), false,
      'an emission inside a branch is still recorded');
  });

  check('editing the rules on the page keeps the branch where it was', () => {
    sandbox.state.slice = 'ArchiveCourse';
    sandbox.patch('command-definition', 'ArchiveCourse', (b) => { b.conditions.push({ leftHandSide: { parameterName: 'courseId' }, predicate: 'startsWith', rightHandSide: 'c', rejection: 'Not a course id' }); });
    const steps = model()['command-definitions'].ArchiveCourse.steps;
    eq(steps.map((step) => sandbox.stepKind(step)), ['rule', 'rule', 'branch'], 'the new rule after the last, the branch kept');
    eq(steps[2], branch, 'unchanged');
    sandbox.patch('command-definition', 'ArchiveCourse', (b) => { b.conditions = []; });
    eq(model()['command-definitions'].ArchiveCourse.steps, [branch], 'removing every rule leaves the branch');
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// A command with a for each (11.0): every page shows it and what it
// emits, read-only, and an edit on the page never drops it.
// ---------------------------------------------------------------
{
  const { id, model } = build('course-simple');
  sandbox.setActiveModelId(id);
  const loop = {
    forEach: ['courseId'], in: { parameterName: 'courseIds' },
    steps: [{ branches: [{
      condition: { leftHandSide: { projection: 'CourseStatus', tags: { courseId: { parameterName: 'courseId' } } }, predicate: 'equals', rightHandSide: { enumMember: 'Existent' } },
      steps: [{ name: 'CourseArchived', parameters: { courseId: { parameterName: 'courseId' } } }],
    }] }],
  };
  sandbox.addDefinition('command-definition', id, 'ArchiveCourses', {
    properties: [{ name: 'courseIds', propertyType: 'CourseId', isOptional: false, isList: true }],
    boundary: [],
    steps: [{ condition: { leftHandSide: { parameterName: 'courseIds' }, predicate: 'isNotEmpty' }, rejection: 'No course' }, loop],
  });

  check('a for each shows on the command page, the rule map and the overview, editable in place', () => {
    const current = model();
    eq(sandbox.modelAdvisories(current).filter((a) => a.name === 'ArchiveCourses'), [], 'advisory-clean');
    sandbox.state.slice = 'ArchiveCourses';
    const slice = sandbox.sliceOf(current, 'ArchiveCourses');
    eq([slice.rules.length, slice.branches.length, slice.emits.length, slice.allEmits.length], [1, 1, 0, 1],
      'one rule and the loop on top, its emission inside');
    const decision = textOf(sandbox.stepDecision(current, slice));
    eq(/For each/.test(decision), false, 'a loop is not a rule: ' + decision);
    const append = textOf(sandbox.stepEmits(current, slice));
    eq(/For each – once per element/.test(append) && append.includes('for each courseId in'), true, append);
    eq(append.includes('emit') && append.includes('Course archived') && append.includes('+ for each'), true,
      'the append step holds the loop and what it records: ' + append);
    const paint = (fn) => { const main = sandbox.document.createElement('div'); fn(current, main); return textOf(main); };
    const map = paint(sandbox.renderRuleMap);
    eq(/for each courseId in .* → if .* → emit Course archived/.test(map), true, 'the rule map says the loop and its arm: ' + map);
    paint(sandbox.renderCoupling);
    for (const fn of ['renderOverview', 'renderEventModel', 'renderMetro', 'renderEvents', 'renderProjections']) paint(sandbox[fn]);
    eq(paint(sandbox.renderEventModel).includes('Archive courses'), true, 'the event model shows the command recording its event');
    eq(sandbox.problems(current).some((p) => p.what === 'Archive courses' && /records nothing/.test(p.why)), false,
      'an emission inside a loop is still recorded');
  });

  check('editing the rules on the page keeps the loop where it was', () => {
    sandbox.state.slice = 'ArchiveCourses';
    sandbox.patch('command-definition', 'ArchiveCourses', (b) => { b.conditions = []; });
    eq(model()['command-definitions'].ArchiveCourses.steps, [loop], 'removing every rule leaves the loop, unchanged');
    sandbox.patch('command-definition', 'ArchiveCourses', (b) => { b.publishes.push({ name: 'CourseArchived', parameters: { courseId: { tagType: 'CourseId', tagValue: 'c9' } } }); });
    const steps = model()['command-definitions'].ArchiveCourses.steps;
    eq([steps[0], sandbox.stepKind(steps[1])], [loop, 'emit'], 'an emission added goes last, the loop kept');
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// Branches and loops authored on the page (11.0): every arm, its
// condition and its steps through the editors, the code view printing
// what was built, and nothing else in the command moved.
// ---------------------------------------------------------------
{
  const { id, model } = build('course-simple');
  sandbox.setActiveModelId(id);
  const cmd = (name) => model()['command-definitions'][name];
  const paintAll = (name) => {
    const slice = sandbox.sliceOf(model(), name);
    const root = sandbox.document.createElement('div');
    root.appendChild(sandbox.stepDecision(model(), slice));
    root.appendChild(sandbox.stepEmits(model(), slice));
    return root;
  };
  const button = (name, label, nth = 0) => {
    const found = findAll(paintAll(name), (n) => n.tag === 'button' && textOf(n) === label);
    if (!found[nth]) throw new Error(`no button "${label}" (${found.length}) in ${textOf(paintAll(name))}`);
    return found[nth];
  };
  const firstSelect = (name) => findAll(paintAll(name), (n) => n.tag === 'select')[0];
  const course = { projection: 'CourseStatus', tags: { courseId: { parameterName: 'courseId' } } };
  const status = (member) => ({ leftHandSide: course, predicate: 'equals', rightHandSide: { enumMember: member } });
  const pickRight = (member) => Object.assign(sandbox.state.ruleDraft, { right: JSON.stringify({ enumMember: member }) });
  const printed = (name) => {
    const text = sandbox.modelToSource(model());
    const start = text.indexOf('command ' + name);
    return text.slice(start, text.indexOf('\n}\n', start) + 2);
  };
  const roundTrips = () => {
    const parsed = sandbox.parseModelSource(sandbox.modelToSource(model()));
    eq(parsed.diagnostics.filter((d) => d.severity === 'error'), [], 'the printed text parses');
    eq(sandbox.modelToSource(model()).includes(' json {'), false, 'and no definition falls back to JSON');
  };

  check('a branch is started from Rules by its first condition, before what is recorded', () => {
    sandbox.closeForms();
    sandbox.state.slice = 'ArchiveCourse';
    button('ArchiveCourse', '+ branch').onclick();
    eq(sandbox.state.adder, 'branch', 'the adder is open');
    firstSelect('ArchiveCourse').onchange({ target: { value: 'projection:CourseStatus' } });
    pickRight('Archived');
    button('ArchiveCourse', 'Add branch').onclick();
    const steps = cmd('ArchiveCourse').steps;
    eq(steps.map((s) => sandbox.stepKind(s)), ['rule', 'branch', 'emit'], 'after the rule, before the emission');
    eq(steps[1], { branches: [{ condition: status('Archived'), steps: [] }] }, 'one arm, nothing in it yet, no message');
  });

  check('an arm takes a reject, a second comparison joined by or, and an else that emits', () => {
    sandbox.closeForms();
    sandbox.state.slice = 'ArchiveCourse';
    button('ArchiveCourse', '+ reject').onclick();
    const form = paintAll('ArchiveCourse');
    findAll(form, (n) => n.tag === 'input' && n.attributes.type === 'text')[0].oninput({ target: { value: 'Course is gone' } });
    findAll(form, (n) => n.tag === 'button' && textOf(n) === 'Add reject')[0].onclick();
    // The rule above offers + and / + or too; the arm's come second.
    button('ArchiveCourse', '+ or', 1).onclick();
    firstSelect('ArchiveCourse').onchange({ target: { value: 'projection:CourseStatus' } });
    pickRight('NonExistent');
    button('ArchiveCourse', 'Add or').onclick();
    button('ArchiveCourse', '+ else').onclick();
    // The else arm's adders are the second set.
    button('ArchiveCourse', '+ emit', 1).onclick();
    const eventPicker = findAll(paintAll('ArchiveCourse'), (n) => n.tag === 'select').find((n) =>
      findAll(n, (o) => o.tag === 'option').some((o) => o.value === 'CourseArchived'));
    eventPicker.onchange({ target: { value: 'CourseArchived' } });
    button('ArchiveCourse', 'Add emit').onclick();
    const branch = cmd('ArchiveCourse').steps[1];
    eq(branch, {
      branches: [{ condition: { any: [status('Archived'), status('NonExistent')] }, steps: [{ reject: 'Course is gone' }] }],
      otherwise: [{ name: 'CourseArchived', parameters: { courseId: { parameterName: 'courseId' } } }],
    }, 'the branch as built, the emission filled from the same-named input');
    eq(printed('ArchiveCourse').includes(
      'if CourseStatus(courseId) == Archived or CourseStatus(courseId) == NonExistent => reject "Course is gone"\n  else => emit CourseArchived { courseId }'),
    true, printed('ArchiveCourse'));
    roundTrips();
  });

  check('a comparison is edited, removed, and the arm reordered and removed in place', () => {
    sandbox.state.slice = 'ArchiveCourse';
    // Edit the second comparison: NonExistent → Existent.
    button('ArchiveCourse', 'Edit', 2).onclick();
    eq(sandbox.state.editStep, 'br:1:0:m1', 'the second comparison is open');
    pickRight('Existent');
    button('ArchiveCourse', 'Save').onclick();
    eq(cmd('ArchiveCourse').steps[1].branches[0].condition, { any: [status('Archived'), status('Existent')] }, 'edited in place');
    // Add an else if, then move it up.
    button('ArchiveCourse', '+ else if').onclick();
    firstSelect('ArchiveCourse').onchange({ target: { value: 'projection:CourseStatus' } });
    pickRight('NonExistent');
    button('ArchiveCourse', 'Add else if').onclick();
    eq(cmd('ArchiveCourse').steps[1].branches.map((arm) => arm.condition), [{ any: [status('Archived'), status('Existent')] }, status('NonExistent')], 'a second arm, before else');
    sandbox.patch('command-definition', 'ArchiveCourse', (b) => sandbox.moveBranchArm(b, [1], 1, -1));
    eq(cmd('ArchiveCourse').steps[1].branches[0].condition, status('NonExistent'), 'moved up');
    sandbox.patch('command-definition', 'ArchiveCourse', (b) => sandbox.removeBranchArm(b, [1], 0));
    // Removing one of two comparisons leaves the other alone.
    sandbox.patch('command-definition', 'ArchiveCourse', (b) => sandbox.setArmCondition(b, [1], 0,
      sandbox.withoutConditionMember(b.steps[1].branches[0].condition, 1)));
    eq(cmd('ArchiveCourse').steps[1].branches, [{ condition: status('Archived'), steps: [{ reject: 'Course is gone' }] }], 'one arm, one comparison');
    eq(cmd('ArchiveCourse').steps[0].rejection, 'Course is not active', 'the top-level rule untouched');
    roundTrips();
  });

  check('a block arm takes a require and a nested if; removing the last arm removes the branch', () => {
    sandbox.closeForms();
    sandbox.state.slice = 'ArchiveCourse';
    button('ArchiveCourse', '+ require').onclick();
    firstSelect('ArchiveCourse').onchange({ target: { value: 'projection:CourseSubscriptionCount' } });
    Object.assign(sandbox.state.ruleDraft, { predicate: 'equals', right: ' literal', rightText: '0', rejection: 'Course has subscribers' });
    button('ArchiveCourse', 'Add rule').onclick();
    const arm = cmd('ArchiveCourse').steps[1].branches[0];
    eq(arm.steps.map((s) => sandbox.stepKind(s)), ['reject', 'rule'], 'the rule after the reject');
    eq(arm.steps[1].rejection, 'Course has subscribers', 'with its message');
    eq(printed('ArchiveCourse').includes('require CourseSubscriptionCount(courseId) == 0\n      else reject "Course has subscribers"'), true, printed('ArchiveCourse'));
    roundTrips();
    sandbox.patch('command-definition', 'ArchiveCourse', (b) => sandbox.removeBranchArm(b, [1], 0));
    eq(cmd('ArchiveCourse').steps.map((s) => sandbox.stepKind(s)), ['rule', 'emit'], 'the branch went with its last arm');
  });

  check('a for each over a list parameter is added from Append, and its body emits per element', () => {
    sandbox.addDefinition('command-definition', id, 'ArchiveCourses', {
      properties: [{ name: 'courseIds', propertyType: 'CourseId', isOptional: false, isList: true }], boundary: [], steps: [],
    });
    sandbox.closeForms();
    sandbox.state.slice = 'ArchiveCourses';
    button('ArchiveCourses', '+ for each').onclick();
    const sourcePicker = firstSelect('ArchiveCourses');
    const values = findAll(sourcePicker, (n) => n.tag === 'option').map((n) => n.value);
    eq(values.includes('list:' + JSON.stringify({ parameterName: 'courseIds' })), true, 'the list parameter is offered: ' + values);
    sourcePicker.onchange({ target: { value: 'list:' + JSON.stringify({ parameterName: 'courseIds' }) } });
    const name = findAll(paintAll('ArchiveCourses'), (n) => n.tag === 'input' && /loop-name/.test(n.className || ''))[0];
    eq(name.attributes.placeholder, 'courseId', 'the element named after the list');
    button('ArchiveCourses', 'Add for each').onclick();
    eq(cmd('ArchiveCourses').steps, [{ forEach: ['courseId'], in: { parameterName: 'courseIds' }, steps: [] }], 'the loop, empty');
    // Its body: an if whose arm emits.
    button('ArchiveCourses', '+ if').onclick();
    firstSelect('ArchiveCourses').onchange({ target: { value: 'projection:CourseStatus' } });
    const target = findAll(paintAll('ArchiveCourses'), (n) => n.tag === 'select')[1];
    eq(findAll(target, (n) => n.tag === 'option').some((n) => n.value === JSON.stringify({ parameterName: 'courseId' })), true,
      'the loop’s name tags the read');
    pickRight('Existent');
    button('ArchiveCourses', 'Add if').onclick();
    eq(textOf(paintAll('ArchiveCourses')).includes('+ require'), false, 'a loop arm takes no rule');
    button('ArchiveCourses', '+ emit').onclick();
    findAll(paintAll('ArchiveCourses'), (n) => n.tag === 'select').find((n) =>
      findAll(n, (o) => o.tag === 'option').some((o) => o.value === 'CourseArchived')).onchange({ target: { value: 'CourseArchived' } });
    button('ArchiveCourses', 'Add emit').onclick();
    eq(textOf(paintAll('ArchiveCourses')).includes('+ reject'), false, 'one emit fills a loop arm');
    eq(printed('ArchiveCourses').includes('for each courseId in courseIds {\n    if CourseStatus(courseId) == Existent => emit CourseArchived { courseId }\n  }'),
      true, printed('ArchiveCourses'));
    eq(advisedOtherwise(model()).filter((a) => a.name === 'ArchiveCourses'), [], 'advisory-clean');
    roundTrips();
  });

  check('a for each is renamed on the page, every use inside following, and its source changed', () => {
    sandbox.closeForms();
    sandbox.state.slice = 'ArchiveCourses';
    sandbox.patch('command-definition', 'ArchiveCourses', (b) => {
      b.properties.push({ name: 'otherIds', propertyType: 'CourseId', isOptional: false, isList: true });
    });
    const at = cmd('ArchiveCourses').steps.findIndex((s) => sandbox.stepKind(s) === 'loop');
    button('ArchiveCourses', 'Edit', 0).onclick();
    eq(sandbox.state.editStep, 'loop:' + at, 'the loop\'s head is open');
    eq(sandbox.state.loopDraft, { source: 'list:' + JSON.stringify({ parameterName: 'courseIds' }), tags: {}, names: { _: 'courseId' } }, 'opened answered');
    const name = () => findAll(paintAll('ArchiveCourses'), (n) => n.tag === 'input' && /loop-name/.test(n.className || ''))[0];
    // Typed and saved in one painted page – typing repaints nothing.
    const once = paintAll('ArchiveCourses');
    findAll(once, (n) => n.tag === 'input' && /loop-name/.test(n.className || ''))[0].oninput({ target: { value: 'archived' } });
    findAll(once, (n) => n.tag === 'button' && textOf(n) === 'Save')[0].onclick();
    const loop = () => cmd('ArchiveCourses').steps[at];
    eq(loop().forEach, ['archived'], 'renamed');
    eq(printed('ArchiveCourses').includes('for each archived in courseIds {\n    if CourseStatus(archived) == Existent => emit CourseArchived { courseId: archived }\n  }'),
      true, 'every use inside follows: ' + printed('ArchiveCourses'));
    // A new source: the element proposed from it, the uses following.
    button('ArchiveCourses', 'Edit', 0).onclick();
    const source = findAll(paintAll('ArchiveCourses'), (n) => n.tag === 'select')[0];
    source.onchange({ target: { value: 'list:' + JSON.stringify({ parameterName: 'otherIds' }) } });
    eq(name().attributes.placeholder, 'otherId', 'named after the list');
    button('ArchiveCourses', 'Save').onclick();
    eq([loop().forEach, loop().in], [['otherId'], { parameterName: 'otherIds' }], 'its source and name');
    eq(printed('ArchiveCourses').includes('if CourseStatus(otherId) == Existent => emit CourseArchived { courseId: otherId }'), true, printed('ArchiveCourses'));
    eq(advisedOtherwise(model()).filter((a) => a.name === 'ArchiveCourses'), [], 'advisory-clean');
    eq(textOf(paintAll('ArchiveCourses')).includes('Edit in code'), false, 'nothing left to the code view');
    roundTrips();
  });

  check('a name of a loop outside it is no use of it: a rename leaves a payload name alone', () => {
    const body = sandbox.deepClone(cmd('ArchiveCourses'));
    body.steps.unshift({ condition: { leftHandSide: { parameterName: 'otherIds' }, predicate: 'isNotEmpty' }, rejection: 'None' });
    body.steps.push({ forEach: ['otherIds'], in: { parameterName: 'courseIds' }, steps: [{ name: 'CourseArchived', parameters: { courseId: { parameterName: 'otherIds' } } }] });
    sandbox.setLoopHead(body, [body.steps.length - 1], { names: ['c'] });
    eq(body.steps[0].condition.leftHandSide, { parameterName: 'otherIds' }, 'the rule outside keeps its name');
    eq(body.steps[body.steps.length - 1].steps[0].parameters.courseId, { parameterName: 'c' }, 'the use inside follows');
  });

  check('a for each over an open read names each open tag', () => {
    sandbox.applyModelSource(id, swap(sandbox.modelToSource(model()), '// Commands', [
      'projection Seat (tag courseId: CourseId, tag studentId: StudentId): boolean = false {',
      '  on StudentSubscribedToCourse => set true',
      '  on StudentUnsubscribedFromCourse => set false',
      '}',
      '',
      '// Commands',
    ].join('\n')));
    sandbox.closeForms();
    sandbox.state.slice = 'ArchiveCourse';
    button('ArchiveCourse', '+ for each').onclick();
    firstSelect('ArchiveCourse').onchange({ target: { value: 'open:Seat' } });
    const pickers = findAll(paintAll('ArchiveCourse'), (n) => n.tag === 'select');
    eq(sandbox.state.loopDraft.tags, { courseId: JSON.stringify({ parameterName: 'courseId' }), studentId: '*' }, 'the course bound, the student open');
    eq(pickers.length >= 3, true, 'a picker per tag');
    button('ArchiveCourse', 'Add for each').onclick();
    const loop = cmd('ArchiveCourse').steps[cmd('ArchiveCourse').steps.length - 1];
    eq(loop, { forEach: ['studentId'], in: { projection: 'Seat', tags: { courseId: { parameterName: 'courseId' }, studentId: { open: true } } }, steps: [] }, 'one name, the open tag’s');
    eq(printed('ArchiveCourse').includes('for each studentId in Seat(courseId, *) {}'), true, printed('ArchiveCourse'));
    roundTrips();
  });

  check('a top-level rule and emission move into an arm and back out, in order, nothing lost', () => {
    sandbox.closeForms();
    sandbox.addDefinition('command-definition', id, 'CloseCourse', {
      properties: [{ name: 'courseId', propertyType: 'CourseId', isOptional: false, isList: false }], boundary: [],
      steps: [
        { condition: status('Existent'), rejection: 'Course is not active' },
        { branches: [{ condition: status('Archived'), steps: [{ reject: 'Gone' }] }], otherwise: [] },
        { name: 'CourseArchived', parameters: { courseId: { parameterName: 'courseId' } } },
      ],
    });
    sandbox.state.slice = 'CloseCourse';
    const original = sandbox.deepClone(cmd('CloseCourse').steps);
    const offers = () => findAll(paintAll('CloseCourse'), (n) => n.tag === 'button' && textOf(n) === 'Move into…');
    const picker = () => findAll(paintAll('CloseCourse'), (n) => n.tag === 'select'
      && findAll(n, (o) => o.tag === 'option').some((o) => textOf(o) === 'into which arm?'))[0];
    eq(offers().length, 2, 'the rule and the emission each offer it');
    offers()[0].onclick();
    const arms = findAll(picker(), (o) => o.tag === 'option').map((o) => [o.value, textOf(o)]).filter(([v]) => v);
    eq(arms.map(([, text]) => text.trim()), ['if CourseStatus(courseId) == Archived', 'else'], 'the arms, by their conditions');
    // The rule into the if arm: before the branch, so first in the arm.
    picker().onchange({ target: { value: JSON.stringify([1, 0]) } });
    eq(cmd('CloseCourse').steps.map((s) => sandbox.stepKind(s)), ['branch', 'emit'], 'out of the top');
    eq(cmd('CloseCourse').steps[0].branches[0].steps, [original[0], { reject: 'Gone' }], 'first in the arm');
    // The emission into else: after the branch, so last there.
    offers()[0].onclick();
    picker().onchange({ target: { value: JSON.stringify([0, 'otherwise']) } });
    eq(cmd('CloseCourse').steps, [{ branches: [{ condition: status('Archived'), steps: [original[0], { reject: 'Gone' }] }], otherwise: [original[2]] }],
      'the emission in else');
    eq(printed('CloseCourse').includes('else => emit CourseArchived { courseId }'), true, printed('CloseCourse'));
    roundTrips();
    // And back out: the rule before the branch, the emission after it.
    const outs = () => findAll(paintAll('CloseCourse'), (n) => n.tag === 'button' && textOf(n) === 'Move out');
    eq(outs().length, 2, 'the rule and the emission move out; a reject has nowhere to go at the top');
    outs()[0].onclick();
    outs()[0].onclick();
    eq(cmd('CloseCourse').steps, original, 'as it was');
    roundTrips();
  });

  check('moving out of a nested arm lands in the outer arm, and a step never moves into itself', () => {
    const body = {
      steps: [{ branches: [{ condition: status('Archived'), steps: [
        { reject: 'A' },
        { branches: [{ condition: status('Existent'), steps: [{ reject: 'B' }] }] },
      ] }] }],
    };
    sandbox.moveStepOutOfArm(body, [0, 0, 1, 0, 0]);
    eq(body.steps[0].branches[0].steps.map((s) => s.reject || sandbox.stepKind(s)), ['A', 'branch', 'B'], 'beside the inner branch, in the outer arm');
    const before = JSON.stringify(body);
    sandbox.moveStepIntoArm(body, [0], [0, 0]);
    eq(JSON.stringify(body), before, 'a branch is not moved into its own arm');
    eq(sandbox.armTargets(body).map((t) => t.listPath), [[0, 0], [0, 0, 1, 0]], 'nested arms are targets too');
  });

  check('a top-level rule joined with and is edited a comparison at a time', () => {
    sandbox.closeForms();
    sandbox.state.slice = 'ArchiveCourse';
    button('ArchiveCourse', '+ and', 0).onclick();
    firstSelect('ArchiveCourse').onchange({ target: { value: 'projection:CourseSubscriptionCount' } });
    Object.assign(sandbox.state.ruleDraft, { predicate: 'equals', right: ' literal', rightText: '0' });
    button('ArchiveCourse', 'Add and').onclick();
    const rule = cmd('ArchiveCourse').steps[0];
    eq(rule.rejection, 'Course is not active', 'the message kept');
    eq(rule.condition.all.length, 2, 'two comparisons, joined by and');
    roundTrips();
  });

  check('a condition as a tree: a comparison joins the whole, is bracketed with one, or joins its group', () => {
    const [a, b, c] = [status('Existent'), status('Archived'), status('NonExistent')];
    eq(sandbox.withConditionJoined(a, [], 'all', b), { all: [a, b] }, 'one comparison joined');
    eq(sandbox.withConditionJoined({ all: [a, b] }, [1], 'any', c), { all: [a, { any: [b, c] }] }, 'bracketed with the comparison');
    eq(sandbox.withConditionJoined({ all: [a, { any: [b, c] }] }, [1], 'any', a), { all: [a, { any: [b, c, a] }] }, 'added to its group');
    eq(sandbox.withConditionJoined({ any: [a, b] }, [], 'all', c), { all: [{ any: [a, b] }, c] }, 'the whole bracketed');
    eq(sandbox.withConditionNode({ all: [a, { any: [b, c] }] }, [1, 0], null), { all: [a, c] }, 'a group of one is its member');
    eq(sandbox.withConditionNode({ all: [a, b] }, [0], null), b, 'one left stands alone');
    eq(sandbox.conditionNodeAt({ all: [a, { any: [b, c] }] }, [1, 1]), c, 'found by its path');
    eq(sandbox.conditionLines({ all: [a, { any: [b, { all: [c, a] }] }] }).map((l) => [l.path.join('.'), l.joiner, l.opens, l.closing.length, l.indent]),
      [['0', null, 0, 0, 0], ['1.0', 'all', 1, 0, 0], ['1.1.0', 'any', 1, 0, 1], ['1.1.1', 'all', 0, 2, 2]], 'laid out as lines');
  });

  check('a rule brackets a comparison with one joined the other way, at any depth, and loses nothing', () => {
    sandbox.closeForms();
    sandbox.state.slice = 'ArchiveCourse';
    const course = (projection) => ({ projection, tags: { courseId: { parameterName: 'courseId' } } });
    const none = { leftHandSide: course('CourseSubscriptionCount'), predicate: 'equals', rightHandSide: 0 };
    const capacity = { leftHandSide: course('CourseCapacity'), predicate: 'greaterThan', rightHandSide: 0 };
    // `Existent and none`: bracket the second with an or.
    button('ArchiveCourse', '+ (… or …)', 1).onclick();
    firstSelect('ArchiveCourse').onchange({ target: { value: 'projection:CourseStatus' } });
    pickRight('Archived');
    button('ArchiveCourse', 'Add or').onclick();
    eq(cmd('ArchiveCourse').steps[0].condition, { all: [status('Existent'), { any: [none, status('Archived')] }] }, 'a group in the and');
    eq(cmd('ArchiveCourse').steps[0].rejection, 'Course is not active', 'the message kept');
    eq(printed('ArchiveCourse').includes('require CourseStatus(courseId) == Existent and (CourseSubscriptionCount(courseId) == 0 or CourseStatus(courseId) == Archived)'),
      true, printed('ArchiveCourse'));
    const page = textOf(sandbox.stepDecision(model(), sandbox.sliceOf(model(), 'ArchiveCourse')));
    eq(page.includes('Edit in code'), false, 'edited on the page: ' + page);
    eq(/and \(.*or .*\)/.test(page), true, 'the group bracketed on the page: ' + page);
    // One deeper: bracket the group's second comparison with an and.
    button('ArchiveCourse', '+ (… and …)', 1).onclick();
    firstSelect('ArchiveCourse').onchange({ target: { value: 'projection:CourseCapacity' } });
    Object.assign(sandbox.state.ruleDraft, { predicate: 'greaterThan', right: ' literal', rightText: '0' });
    button('ArchiveCourse', 'Add and').onclick();
    eq(cmd('ArchiveCourse').steps[0].condition, { all: [status('Existent'), { any: [none, { all: [status('Archived'), capacity] }] }] }, 'a group in the group');
    roundTrips();
    // Add to the outer group from its last line.
    button('ArchiveCourse', '+ or in (…)').onclick();
    firstSelect('ArchiveCourse').onchange({ target: { value: 'projection:CourseStatus' } });
    pickRight('NonExistent');
    button('ArchiveCourse', 'Add or').onclick();
    eq(cmd('ArchiveCourse').steps[0].condition.all[1].any.length, 3, 'three in the or');
    // Edit the innermost comparison: its path names it.
    sandbox.state.editStep = null;
    const editKey = 'rule:0:m1.1.1';
    const edits = findAll(paintAll('ArchiveCourse'), (n) => n.tag === 'button' && textOf(n) === 'Edit');
    edits[3].onclick();
    eq(sandbox.state.editStep, editKey, 'the innermost comparison is open');
    Object.assign(sandbox.state.ruleDraft, { rightText: '5' });
    button('ArchiveCourse', 'Save').onclick();
    eq(cmd('ArchiveCourse').steps[0].condition.all[1].any[1].all[1].rightHandSide, 5, 'edited in place');
    // Removing a comparison of the inner group leaves its other one.
    sandbox.patch('command-definition', 'ArchiveCourse', (body) => {
      body.steps[0].condition = sandbox.withConditionNode(body.steps[0].condition, [1, 1, 1], null);
    });
    eq(cmd('ArchiveCourse').steps[0].condition, { all: [status('Existent'), { any: [none, status('Archived'), status('NonExistent')] }] },
      'the inner group of one is its comparison');
    // The whole bracketed: (… ) or …
    button('ArchiveCourse', '+ or', 0).onclick();
    firstSelect('ArchiveCourse').onchange({ target: { value: 'projection:CourseCapacity' } });
    Object.assign(sandbox.state.ruleDraft, { predicate: 'greaterThan', right: ' literal', rightText: '0' });
    button('ArchiveCourse', 'Add or').onclick();
    eq(Object.keys(cmd('ArchiveCourse').steps[0].condition), ['any'], 'the whole or-ed');
    roundTrips();
  });

  check('an arm\'s condition takes a bracketed group the same way', () => {
    sandbox.closeForms();
    sandbox.state.slice = 'ArchiveCourse';
    button('ArchiveCourse', '+ branch').onclick();
    firstSelect('ArchiveCourse').onchange({ target: { value: 'projection:CourseStatus' } });
    pickRight('Archived');
    button('ArchiveCourse', 'Add branch').onclick();
    const at = cmd('ArchiveCourse').steps.findIndex((s) => sandbox.stepKind(s) === 'branch');
    sandbox.patch('command-definition', 'ArchiveCourse', (body) => {
      body.steps[at].branches[0].condition = { all: [status('Archived'), status('Existent')] };
    });
    sandbox.state.adder = 'br:' + at + ':0:g1:any';
    firstSelect('ArchiveCourse').onchange({ target: { value: 'projection:CourseStatus' } });
    pickRight('NonExistent');
    button('ArchiveCourse', 'Add or').onclick();
    eq(cmd('ArchiveCourse').steps[at].branches[0].condition,
      { all: [status('Archived'), { any: [status('Existent'), status('NonExistent')] }] }, 'bracketed in the arm');
    eq(printed('ArchiveCourse').includes('if CourseStatus(courseId) == Archived and (CourseStatus(courseId) == Existent or CourseStatus(courseId) == NonExistent) =>'),
      true, printed('ArchiveCourse'));
    roundTrips();
    sandbox.patch('command-definition', 'ArchiveCourse', (body) => sandbox.removeStepAt(body, [at]));
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// Undo batching: however many appends one gesture makes – nested
// `run` calls included – the gesture is one undo step.
// ---------------------------------------------------------------
{
  const id = sandbox.createDcbModel('Undo Batch Probe');
  sandbox.setActiveModelId(id);

  check('one gesture with several appends is one undo step', () => {
    const before = sandbox.loadEvents().length;
    sandbox.run(() => {
      addTaggedEvent(id, 'AHappened', { properties: [] });
      sandbox.run(() => addTaggedEvent(id, 'BHappened', { properties: [] }));
    });
    eq(sandbox.loadEvents().length, before + 2, 'two appends');
    sandbox.undo();
    eq(sandbox.loadEvents().length, before, 'one undo drops the whole gesture');
    const model = sandbox.projectState()[id];
    eq(Object.keys(model['event-definitions']), [], 'both definitions gone');
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// Two tabs share one log. Each sees the other's edits as they land,
// and each undoes only its own – and only while the model has not been
// changed elsewhere since.
// ---------------------------------------------------------------
{
  const id = sandbox.createDcbModel('Two Tabs Probe');
  sandbox.setActiveModelId(id);
  // Another tab's append: the log grows in storage, behind this tab's
  // back, and the browser says so with a `storage` event.
  const otherTabAppends = (name) => {
    const events = JSON.parse(store.get(sandbox.EVENT_LOG_KEY));
    events.push({ sequence: events.length, timestamp: '', type: 'event-definition-added',
      data: { 'dcb-model-id': id, name, body: { properties: [], tags: [] } } });
    store.set(sandbox.EVENT_LOG_KEY, JSON.stringify(events));
    dispatch('storage', { key: sandbox.EVENT_LOG_KEY });
  };

  check('another tab\'s edit shows here as soon as it lands', () => {
    sandbox.projectState();
    otherTabAppends('ElsewhereHappened');
    eq('ElsewhereHappened' in sandbox.projectState()[id]['event-definitions'], true, 'seen without a write here');
  });

  check('each tab keeps the model it opened', () => {
    const other = sandbox.createDcbModel('Opened Elsewhere');
    // Another tab opens `other`: only the browser-wide last-opened moves.
    store.set('dcb-playground:model', other);
    eq(sandbox.activeModelId(), id, 'this tab stays on its own');
    const tab = new Map(sessionStore);
    sessionStore.clear();
    eq(sandbox.activeModelId(), other, 'a fresh tab starts on the last one opened');
    sessionStore.set('dcb-playground:model', 'deleted-elsewhere');
    eq(sandbox.activeModelId(), other, 'a tab whose model is gone lands there too');
    for (const [k, v] of tab) sessionStore.set(k, v);
    sandbox.setActiveModelId(id);
  });

  check('this tab\'s undo history is its own', () => {
    sandbox.run(() => addTaggedEvent(id, 'HereHappened', { properties: [] }));
    eq([...store.keys()].some((k) => k.startsWith('dcb-playground:undo')), false, 'not in shared storage');
    eq([...sessionStore.keys()].some((k) => k.startsWith('dcb-playground:undo')), true, 'in the tab\'s own');
  });

  check('undo is refused once another tab has changed the model since', () => {
    sandbox.run(() => addTaggedEvent(id, 'MineHappened', { properties: [] }));
    otherTabAppends('TheirsHappened');
    const before = sandbox.loadEvents().length;
    sandbox.undo();
    eq(sandbox.loadEvents().length, before, 'nothing cut off');
    const events = sandbox.projectState()[id]['event-definitions'];
    eq(['MineHappened', 'TheirsHappened'].every((name) => name in events), true, 'both edits kept');
  });

  check('a redo is dropped once another tab has changed the model', () => {
    sandbox.run(() => addTaggedEvent(id, 'UndoneHere', { properties: [] }));
    sandbox.undo();
    otherTabAppends('ThenThere');
    const before = sandbox.loadEvents().length;
    sandbox.redo();
    eq(sandbox.loadEvents().length, before, 'nothing re-appended');
    eq('UndoneHere' in sandbox.projectState()[id]['event-definitions'], false, 'still undone');
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// The log compacts itself past a size, and nobody is asked because
// nothing they can see changes: every step this tab can undo is kept,
// moved the distance the log moved.
// ---------------------------------------------------------------
{
  const id = sandbox.createDcbModel('Compaction Probe');
  sandbox.setActiveModelId(id);
  sessionStore.clear();       // this tab's history starts here
  const events = () => Object.keys(sandbox.projectState()[id]['event-definitions']);
  const shifts = [];
  sandbox.onCompact(({ shift }) => shifts.push(shift));
  const compacting = (fn) => {
    sandbox.setLogCompactionThreshold(1);
    try { fn(); } finally { sandbox.setLogCompactionThreshold(1000 * 1000); }
  };

  check('undo and redo work across a compaction, step by step', () => {
    compacting(() => {
      for (const name of ['FirstHappened', 'SecondHappened', 'ThirdHappened']) {
        sandbox.run(() => addTaggedEvent(id, name, { properties: [] }));
      }
    });
    eq(events(), ['FirstHappened', 'SecondHappened', 'ThirdHappened'], 'all three');
    eq(shifts.some((shift) => shift < 0), true, `the log really was compacted under the steps: ${shifts}`);
    sandbox.undo();
    eq(events(), ['FirstHappened', 'SecondHappened'], 'the last undone');
    sandbox.undo();
    eq(events(), ['FirstHappened'], 'then the one before');
    compacting(() => sandbox.redo());
    eq(events(), ['FirstHappened', 'SecondHappened'], 'redone');
    sandbox.undo();
    eq(events(), ['FirstHappened'], 'and undone again');
  });

  check('once old steps fall off the history, what they built is folded and the rest still undo', () => {
    // Undo keeps sixty steps; past them, the oldest step's edits are
    // history nothing can reach, and compaction folds them – while
    // every step still held keeps its events.
    sandbox.run(() => addTaggedEvent(id, 'Flip', { properties: [] }));
    const names = ['Flip', 'Flop'];
    shifts.length = 0;
    compacting(() => {
      for (let i = 0; i < 64; i++) {
        sandbox.run(() => sandbox.renameDefinition('event-definition', id, names[i % 2], names[(i + 1) % 2]));
      }
    });
    eq(shifts.some((shift) => shift < 0), true, `compacted under held marks: ${shifts}`);
    eq(events().includes('Flip'), true, 'an even number of renames ends where it began');
    sandbox.undo();
    eq(events().includes('Flop'), true, 'one undo: one rename back');
    sandbox.undo();
    eq(events().includes('Flip'), true, 'and the one before it');
  });

  check('a gesture still being batched is not folded under itself', () => {
    const before = events();
    compacting(() => sandbox.run(() => {
      addTaggedEvent(id, 'BatchedA', { properties: [] });
      addTaggedEvent(id, 'BatchedB', { properties: [] });
    }));
    sandbox.undo();
    eq(events(), before, 'one undo takes the whole gesture back');
  });

  check('a model\'s oldest step is not folded under another model\'s edits', () => {
    const other = sandbox.createDcbModel('Busy Elsewhere');
    sandbox.run(() => addTaggedEvent(id, 'KeptForUndo', { properties: [] }));
    const before = events();
    compacting(() => {
      for (let i = 0; i < 5; i++) sandbox.run(() => addTaggedEvent(other, 'Busy' + i, { properties: [] }));
    });
    sandbox.setActiveModelId(id);
    sandbox.undo();
    eq(events(), before.filter((name) => name !== 'KeptForUndo'), 'still undoable');
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// The history over plain values (model.js): a tab's histories and a
// log's events in, the log as it then is out – no storage, no page.
// ---------------------------------------------------------------
{
  const ev = (id, name) => ({ timestamp: 't-' + name, type: 'event-definition-added', data: { 'dcb-model-id': id, name } });
  const label = (group) => group.map((e) => e.data.name).join('+');
  const names = (events) => events.map((e) => e.data.name);
  const start = () => {
    const events = [ev('a', 'a1'), ev('b', 'b1'), ev('a', 'a2'), ev('b', 'b2')];
    const histories = { models: {} };
    sandbox.markHistories(histories, [events[0]], { label });
    sandbox.markHistories(histories, [events[1]], { label });
    sandbox.markHistories(histories, [events[2]], { label, agent: true });
    return { events, histories };
  };

  check('a step is taken out of the middle of the log, and put back at its end', () => {
    const { events, histories } = start();
    const back = sandbox.travelHistory(histories, events, 'a', -1);
    eq([names(back.events), back.moved], [['a1', 'b1', 'b2'], -1], 'a2 out, b2 untouched');
    eq(back.events.map((e) => e.sequence), [0, 1, 2], 'renumbered');
    eq(histories.models.a.undone.map((step) => [step.label, step.agent]), [['a2', true]], 'held for redo, as it was marked');
    const forth = sandbox.travelHistory(histories, back.events, 'a', 1);
    eq([names(forth.events), forth.moved], [['a1', 'b1', 'b2', 'a2'], 1], 'and back, after what came since');
  });

  check('a model changed elsewhere refuses, and its history starts again', () => {
    const { events, histories } = start();
    const result = sandbox.travelHistory(histories, [...events, ev('a', 'a3')], 'a', -1, 'now');
    eq(result, { refused: true }, 'refused');
    eq([histories.models.a, histories.restarted.a], [undefined, 'now'], 'dropped, and when noted');
    eq(sandbox.travelHistory(histories, events.slice(0, 3), 'b', -1).moved, -1, 'another model\'s history still moves');
  });

  check('compaction may fold up to the oldest event a history still needs', () => {
    const { events, histories } = start();
    eq(sandbox.historyFloor(histories, events), 0, 'a1 is the first of model a\'s oldest step');
    eq(sandbox.historyFloor({ models: {} }, events), events.length, 'no history needs nothing');
  });

  check('creating or deleting a model is no step; a deletion comes back to be offered', () => {
    const histories = { models: {} };
    sandbox.markHistories(histories, [ev('a', 'a1')], { label });
    const deletion = { timestamp: 't', type: 'dcb-model-deleted', data: { 'dcb-model-id': 'a' } };
    eq(sandbox.markHistories(histories, [deletion], { label }), [['a', deletion]], 'the deletion, to offer back');
    eq(histories.models.a, undefined, 'and the history gone with the model');
    sandbox.markHistories(histories, [{ timestamp: 't', type: 'dcb-model-created', data: { 'dcb-model-id': 'c' } }], { label });
    eq(histories.models.c, undefined, 'a creation starts nothing to undo');
  });
}

// ---------------------------------------------------------------
// Every model has a history of its own. A step is the model's last
// events, taken out of the shared log wherever they sit – so what
// other models appended since stays exactly as it was.
// ---------------------------------------------------------------
{
  sessionStore.clear();
  const a = sandbox.createDcbModel('History A');
  const b = sandbox.createDcbModel('History B');
  const names = (id) => Object.keys(sandbox.projectState()[id]['event-definitions']);
  const ofModel = (id) => JSON.stringify(sandbox.loadEvents().filter((e) => e.data['dcb-model-id'] === id)
    .map(({ timestamp, type, data }) => ({ timestamp, type, data })));
  const history = (id) => sandbox.historySteps(sandbox.undoLog(), id);

  check('creating a model is where its history starts, not a step in it', () => {
    eq(history(a).done.length, 0, 'nothing to undo');
  });

  check('undo in one model leaves another model\'s later edits alone', () => {
    sandbox.setActiveModelId(a);
    sandbox.run(() => addTaggedEvent(a, 'AFirst', { properties: [] }));
    sandbox.run(() => addTaggedEvent(b, 'BAfter', { properties: [] }));
    const bBefore = ofModel(b);
    sandbox.undo();
    eq(names(a), [], 'the step undone');
    eq(ofModel(b), bBefore, 'B exactly as it was');
    eq(names(b), ['BAfter'], 'and still there');
    const seq = sandbox.loadEvents().map((e) => e.sequence);
    eq(seq, seq.map((_, i) => i), 'the log numbered without a gap');
  });

  check('redo puts the step back, after what other models appended', () => {
    sandbox.run(() => addTaggedEvent(b, 'BMeanwhile', { properties: [] }));
    sandbox.redo();
    eq(names(a), ['AFirst'], 'redone');
    eq(names(b), ['BAfter', 'BMeanwhile'], 'B untouched');
  });

  check('each model undoes only its own steps', () => {
    sandbox.setActiveModelId(b);
    sandbox.undo();
    eq(names(b), ['BAfter'], 'B\'s last step');
    eq(names(a), ['AFirst'], 'A\'s untouched');
  });

  check('one gesture across two models is one step in each', () => {
    sandbox.run(() => {
      addTaggedEvent(a, 'ABoth', { properties: [] });
      addTaggedEvent(b, 'BBoth', { properties: [] });
    });
    sandbox.setActiveModelId(a);
    sandbox.undo();
    eq(names(a), ['AFirst'], 'A\'s part undone');
    eq(names(b).includes('BBoth'), true, 'B\'s part kept');
  });

  check('a jump moves several steps in one write of the log', () => {
    sandbox.run(() => addTaggedEvent(a, 'ASecond', { properties: [] }));
    sandbox.run(() => addTaggedEvent(a, 'AThird', { properties: [] }));
    let writes = 0;
    const setItem = sandbox.localStorage.setItem;
    sandbox.localStorage.setItem = (k, v) => { if (k === sandbox.EVENT_LOG_KEY) writes++; return setItem(k, v); };
    try {
      eq(sandbox.travel(a, -3), -3, 'three back');
      eq(names(a), [], 'to before the first');
      eq(sandbox.travel(a, 2), 2, 'two forward');
    } finally { sandbox.localStorage.setItem = setItem; }
    eq(names(a), ['AFirst', 'ASecond'], 'there');
    eq(writes, 2, 'one write each way');
    sandbox.travel(a, 1);
  });

  check('a model changed elsewhere refuses, and only that model\'s history goes', () => {
    sandbox.setActiveModelId(a);
    const events = JSON.parse(store.get(sandbox.EVENT_LOG_KEY));
    events.push({ sequence: events.length, timestamp: 'elsewhere', type: 'event-definition-added',
      data: { 'dcb-model-id': a, name: 'FromAnotherTab', body: { properties: [], tags: [] } } });
    store.set(sandbox.EVENT_LOG_KEY, JSON.stringify(events));
    dispatch('storage', { key: sandbox.EVENT_LOG_KEY });
    const before = sandbox.loadEvents().length;
    sandbox.undo();
    eq(sandbox.loadEvents().length, before, 'nothing taken out');
    eq(history(a).done.length, 0, 'A\'s history dropped');
    eq(history(b).done.length > 0, true, 'B\'s kept');
  });

  check('an agent\'s tool call is one step, marked as the agent\'s', () => {
    sandbox.asAgent(() => {
      addTaggedEvent(a, 'AgentOne', { properties: [] });
      addTaggedEvent(a, 'AgentTwo', { properties: [] });
    });
    eq(history(a).done.length, 1, 'one step');
    eq(history(a).done[0].agent, true, 'the agent\'s');
    sandbox.run(() => addTaggedEvent(a, 'Mine', { properties: [] }));
    eq(history(a).done[1].agent, false, 'a gesture is not');
  });

  check('a model keeps its last sixty steps', () => {
    for (let i = 0; i < 65; i++) sandbox.run(() => addTaggedEvent(b, 'Many' + i, { properties: [] }));
    eq(history(b).done.length, 60, 'sixty');
    eq(history(b).done[59].label.includes('Many64'), true, 'the newest kept');
  });

  check('a deleted model is offered back once, and comes back whole', () => {
    const before = names(b);
    sandbox.run(() => sandbox.deleteDcbModel(b));
    eq(b in sandbox.projectState(), false, 'gone');
    eq(history(b).done.length, 0, 'with its history');
    const deleted = sandbox.loadEvents().find((e) => e.type === 'dcb-model-deleted' && e.data['dcb-model-id'] === b);
    sandbox.run(() => sandbox.restoreDeleted(b, sandbox.eventStamp(deleted)));
    eq(names(b), before, 'back as it was');
    eq(sandbox.activeModelId(), b, 'and open');
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// Optional properties in the payload editors. "No value" is a state
// the interface shows – the explicit null – and never the empty
// string; the save path spells the null out into everything a draft
// left unset.
// ---------------------------------------------------------------
{
  const id = sandbox.createDcbModel('Optional Probe');
  const model = () => sandbox.projectState()[id];
  const property = { name: 'notiz', propertyType: 'string', isOptional: true, isList: false };

  // The stub's `setAttribute` is inert, so the checkbox is findable
  // only as the input `h` gave no class – which the one real text
  // input always has.
  const toggleOf = (card) => findAll(card, (n) => n.tag === 'input' && !n.className)[0];

  check('an unset optional field is a "no value" chip, not an input', () => {
    const draft = { notiz: null };
    const where = { root: () => draft, suggest: () => [] };
    const card = sandbox.valueEditor(model(), property, ['notiz'], where);
    eq(findAll(card, (n) => n.tag === 'input' && n.className === 'vin').length, 0, 'nothing to type into');
    eq(textOf(card).includes('no value'), true, 'and it says so');
    eq(!!toggleOf(card), true, 'with the toggle there to change that');
  });

  check('ticking it opens the editor; unticking writes the null back', () => {
    const draft = { notiz: null };
    const where = { root: () => draft, suggest: () => [] };
    let card = sandbox.valueEditor(model(), property, ['notiz'], where);
    toggleOf(card).onchange({ target: { checked: true } });
    eq(draft.notiz, '', 'set, as the blank it starts from – a value now, not the null');
    card = sandbox.valueEditor(model(), property, ['notiz'], where);
    eq(findAll(card, (n) => n.tag === 'input' && n.className === 'vin').length, 1, 'the ordinary editor is back');
    toggleOf(card).onchange({ target: { checked: false } });
    eq(draft.notiz, null, 'null, distinct from the empty string it just held');
  });

  check('saving spells the null into whatever a draft left unset', () => {
    addTaggedEvent(id, 'NotizErfasst', {
      properties: [
        { name: 'anordnungId', propertyType: 'string', isOptional: false, isList: false },
        property,
      ],
    });
    const given = (data) => sandbox.canonicalScenario(model(), 'projection-scenario-definition',
      { given: [{ event: 'NotizErfasst', data }] }).given[0].data;
    eq(given({ anordnungId: 'a2' }), { anordnungId: 'a2', notiz: null }, 'the unset optional is now the explicit null');
    eq(given({ anordnungId: 'a1', notiz: '' }).notiz, '', 'the empty string is a value and stays one');
  });

  check('a stored scenario runs once per revision, wherever its status is shown', () => {
    let shipped = null;
    for (let i = 0; !shipped; i++) {
      const loadedId = sandbox.loadPredefinedModel(i);
      const loaded = projectState()[loadedId];
      if (Object.keys(loaded['scenario-definitions'] || {}).length) shipped = loaded;
      else sandbox.deleteDcbModel(loaded.id);
    }
    const [body] = Object.values(shipped['scenario-definitions']);
    const run = sandbox.storedScenarioRun('scenario-definition', shipped, body);
    eq(sandbox.storedScenarioRun('scenario-definition', shipped, body) === run, true, 'the same run while nothing changed');
    eq(run.status, 'current', 'and it holds');
    const entries = Object.values(shipped['scenario-definitions']).map((b) => ({ body: b }));
    eq(sandbox.failingScenarios('scenario-definition', shipped, entries), 0, 'none of the shipped ones failing');
    sandbox.deleteDcbModel(shipped.id);
  });

  // 11.0: the page's save spells the null into what a draft left
  // unset, an optional list too; code is stored as written, a property
  // left out unspecified (a partial scenario).
  check('saved from the page, a draft spells out its nulls; applied as code, a scenario is stored as written', () => {
    addTaggedEvent(id, 'NotizenErfasst', {
      properties: [
        { name: 'anordnungId', propertyType: 'string', isOptional: false, isList: false },
        { name: 'notiz', propertyType: 'string', isOptional: true, isList: false },
        { name: 'anhaenge', propertyType: 'string', isOptional: true, isList: true },
      ],
    });
    const body = () => ({ projection: 'X', given: [{ event: 'NotizenErfasst', data: { anordnungId: 'a1' } }] });
    const saved = sandbox.canonicalScenario(model(), 'projection-scenario-definition', body());
    const applied = sandbox.completeScenario(model(), { kind: 'projection-scenario-definition', body: body() }).body;
    eq(applied.given[0].data, { anordnungId: 'a1' }, 'as written');
    eq(saved.given[0].data, { anordnungId: 'a1', notiz: null, anhaenge: null }, 'an optional list left unset is null too');
  });
}

// ---------------------------------------------------------------
// A mark reaches `pick` as an option's own third element, never
// detected out of the text: only the caller knows where a mark ends,
// so a modifier sequence ("👮🏻‍♀️") stays whole and a non-emoji mark
// ("﹟") is carried the same way. In the option itself the name leads
// the text – native type-ahead searches option text and nothing else,
// so this is what keeps a select keyboard-searchable – and the mark
// trails in its own span for the customizable-select CSS to re-front.
// ---------------------------------------------------------------
{
  const spansOf = (option) => (option.children || []).map((s) => [s.className, textOf(s)]);

  check('a passed mark trails the name in its own span, whole', () => {
    const sel = sandbox.pick(
      [['A', 'Anordnung', '👮🏻‍♀️'], ['K', 'Course Capacity Changed', '﹟'], ['C', 'Course']],
      'A', () => {});
    const options = findAll(sel, (n) => n.tag === 'option');
    eq(spansOf(options[0]), [['label', 'Anordnung'], ['icon', '👮🏻‍♀️']],
      'name first for type-ahead, the emoji cluster untouched in the icon span');
    eq(spansOf(options[1]), [['label', 'Course Capacity Changed'], ['icon', '﹟']],
      'a non-emoji mark is a mark like any other');
    eq(textOf(options[2]), 'Course', 'an option without a mark stays plain text');
    eq(sel.children[0].tag, 'button',
      'and the customizable-select face is in place for browsers that render it');
  });

  check('grouped rows lift their shared mark into the group label', () => {
    const sel = sandbox.pick([
      ['a', 'course · capacity', '📚'],
      ['b', 'course · seats', '📚'],
      ['c', 'student · name', '🧑‍🎓'],
    ], 'a', () => {});
    const groups = findAll(sel, (n) => n.tag === 'optgroup');
    eq(groups.map((g) => g.label), ['📚 course'],
      'the two-row alias groups under a mark-led label, outside type-ahead');
    eq(findAll(groups[0], (n) => n.tag === 'option').map(textOf), ['capacity', 'seats'],
      'its rows stay plain suffixes');
    const single = findAll(sel, (n) => n.tag === 'option' && textOf(n).includes('student'));
    eq(spansOf(single[0]), [['label', 'student · name'], ['icon', '🧑‍🎓']],
      'a group of one stays a full-text option, mark trailing');
  });

  check('a placeholder is asked, never offered', () => {
    const sel = sandbox.pick([['a', 'A'], ['b', 'B']], '', () => {}, 'event');
    const [first] = findAll(sel, (n) => n.tag === 'option');
    eq([first.value, first.className, textOf(first)], ['', 'placeholder', 'event'], 'it leads, valued ""');
    eq(['disabled', 'hidden', 'selected'].map((k) => k in first.attributes), [true, true, true],
      'out of the list, and the face while nothing is chosen');
    const chosen = sandbox.pick([['a', 'A']], 'a', () => {}, 'event');
    eq('selected' in findAll(chosen, (n) => n.tag === 'option')[0].attributes, false,
      'not once something is');
    eq('disabled' in sandbox.pick([], '', () => {}, 'pick an event first').attributes, true,
      'a picker with nothing to offer is disabled');
  });

  check('"none" and the actions are ruled off from the values', () => {
    // ' new' is `NEW`, the sentinel a "+ New…" row carries.
    const sel = sandbox.pick([['', 'none'], ['a', 'A'], [' new', '+ New member…']], 'a', () => {});
    eq(sel.children.slice(1).map((n) => n.tag === 'hr' ? 'hr' : n.className || n.value),
      ['none', 'hr', 'a', 'hr', 'action'], 'a rule after the none, one before the action');
    const action = sel.children[sel.children.length - 1];
    eq(textOf(action), '+ New member…', 'the action reads whole');
  });

  check('custom types section the type list; built-ins alone do not', () => {
    const { model } = build('course-simple');
    const sel = sandbox.pick(sandbox.typeOptions(model()), 'integer', () => {});
    const groups = findAll(sel, (n) => n.tag === 'optgroup');
    eq(groups.map((g) => g.label), ['Built-in', 'Custom'], 'two sections');
    eq(findAll(groups[1], (n) => n.tag === 'option').map(textOf),
      ['Course id tag', 'Course status enum', 'Student id tag'], 'each custom type says what it is');
    const bare = sandbox.typeRows(model(), ['boolean', 'integer', 'string']);
    eq(bare.every((row) => row.length === 2), true, 'no sections while nothing is custom');
  });
}

// ---------------------------------------------------------------
// A command's place within a feature is never chosen – the groups list
// their commands alphabetically, by the name they are shown under.
// Dropping a command anywhere in a group relies on this: it can only
// mean "into this group", never "at this position".
// ---------------------------------------------------------------
{
  const { id, model } = build(GROUPED);

  check('commands within a feature sit alphabetically, wherever they were added', () => {
    const feature = sandbox.featureOf(Object.values(model()['command-definitions'])[0]);
    addDefinition('command-definition', id, 'AaaFirstByName', {
      feature, properties: [], boundary: [], conditions: [], publishes: [],
    });
    for (const group of sandbox.featureGroups(model())) {
      const shown = group.commands.map(sandbox.readable);
      eq(shown, [...shown].sort((a, b) => a.localeCompare(b)),
        'group "' + group.name + '" reads in display order');
    }
    const home = sandbox.featureGroups(model()).find((g) => g.name === feature);
    eq(home.commands[0], 'AaaFirstByName', 'the latecomer sorts to the front, not the end');
  });
}

// ---------------------------------------------------------------
// One handler per event type is enforced by omission: the projection
// editor's event picker offers only events no other handler row has
// already claimed – a row's own event stays, or the picker could not
// render its current choice.
// ---------------------------------------------------------------
{
  check('an event another handler row claims is not offered again', () => {
    const names = ['Assigned', 'Unassigned', 'Archived'];
    const handlers = [
      { event: 'Assigned', operation: 'append', value: { eventProperty: 'courseId' } },
      { event: '', operation: 'set', value: '' },
    ];
    eq(sandbox.unhandledEventChoices(names, handlers, handlers[1]),
      ['Unassigned', 'Archived'], 'the fresh row sees only what is free');
    eq(sandbox.unhandledEventChoices(names, handlers, handlers[0]),
      ['Assigned', 'Unassigned', 'Archived'], 'a row keeps its own event on offer');
    eq(sandbox.unhandledEventChoices(names, [], null), names, 'nothing claimed, everything offered');
  });
}

// ---------------------------------------------------------------
// Saying "the course exists" – rendering only, never storage.
// ---------------------------------------------------------------
{
  const { model } = build(GROUPED);
  const body = () => lists(model()['command-definitions'].SubscribeStudentToCourse);
  const partsOf = (condition) => sandbox.conditionParts(condition, model(), body());

  check('an enum status is left to say itself', () => {
    const status = {
      leftHandSide: { alias: 'course', property: 'status' },
      predicate: 'equals', rightHandSide: { enumMember: 'Existent' },
    };
    eq(partsOf(status), { left: 'course · status', verb: 'is', right: 'Existent' },
      'its states are named, and those names are the sentence');
  });

  check('without a model the reading is literal, and still correct', () => {
    const exists = { leftHandSide: { alias: 'student', property: 'exists' }, predicate: 'isTrue' };
    eq(sandbox.conditionParts(exists),
      { left: 'student · exists', verb: 'holds', right: null }, 'no context, no sugar');
  });

}

// ---------------------------------------------------------------
// What a change may do to a fold, and what it may set it to – offered
// per type rather than as one table for everything.
// ---------------------------------------------------------------
{
  const { operationsFor, hasSuccessor, offersSuccessor, handlerValueChoices } = sandbox;

  check('the operations offered follow the type held', () => {
    const { model } = build(GROUPED);
    eq(operationsFor(model(), { valueType: 'boolean', isList: false }), ['set'],
      'a boolean only ever becomes something – it does not go up by or gain');
    eq(operationsFor(model(), { valueType: 'CourseStatus', isList: false }), ['set'],
      'nor does an enum');
    eq(operationsFor(model(), { valueType: 'integer', isList: false }),
      ['set', 'increment', 'decrement'], 'an integer counts');
    eq(operationsFor(model(), { valueType: 'StudentId', isList: true }),
      ['set', 'append', 'remove'], 'and a list gains and loses');
  });

  check('a value type over a number counts like the number it wraps', () => {
    const { id, model } = build(GROUPED);
    addDefinition('custom-type-definition', id, 'Hours', { schema: { type: 'integer' } });
    addDefinition('custom-type-definition', id, 'Rate', { schema: { type: 'number' } });
    eq(operationsFor(model(), { valueType: 'Hours', isList: false }),
      ['set', 'increment', 'decrement'], 'an integer by another name still counts');
    eq(operationsFor(model(), { valueType: 'Rate', isList: false }),
      ['set', 'increment', 'decrement'], 'and so does a number');
    eq(operationsFor(model(), { valueType: 'StudentId', isList: false }), ['set'],
      'a value type over a string does not');
  });

  check('the change adder offers only the operations the target admits', () => {
    const { id, model } = build(GROUPED);
    sandbox.setActiveModelId(id);
    const painted = (projection) => {
      sandbox.state.adder = 'chg:StudentRegistered';
      sandbox.state.changeDraft = {
        eventName: 'StudentRegistered',
        target: JSON.stringify({ projection }),
        operation: 'set', value: '',
      };
      const main = sandbox.document.createElement('div');
      main.appendChild(sandbox.changeAdder(model(), 'StudentRegistered'));
      return main;
    };
    // The reported bug: a boolean was offered every operation there is.
    const bool = textOf(painted('Student.exists'));
    eq(/increment|decrement|append|remove/.test(bool), false,
      'nothing an existence flag cannot do is on screen');
    eq(bool.includes('set'), true, 'only "set", and it is said rather than picked');

    const counted = painted('Student.subscriptionCount');
    const ops = findAll(counted, (n) => n.tag === 'select')
      .map((sel) => (sel.children || []).map(textOf).join('|'))
      .find((text) => text.includes('increment'));
    eq(!!ops, true, 'an integer still gets the picker, because it has a choice');
    sandbox.closeForms();
  });

  check('a boolean target offers true and false as values', () => {
    const { id, model } = build(GROUPED);
    sandbox.setActiveModelId(id);
    sandbox.state.adder = 'chg:StudentRegistered';
    sandbox.state.changeDraft = {
      eventName: 'StudentRegistered',
      target: JSON.stringify({ projection: 'Student.exists' }),
      operation: 'set', value: '',
    };
    const main = sandbox.document.createElement('div');
    main.appendChild(sandbox.changeAdder(model(), 'StudentRegistered'));
    const text = textOf(main);
    eq(text.includes('true') && text.includes('false'), true, 'both are pickable');
    // Picked, they are the values themselves – the picker row is the
    // JSON, so it round-trips through `draftOperand` untouched.
    eq(sandbox.draftOperand({ value: 'true' }, 'value'), true, 'true parses to true');
    eq(sandbox.draftOperand({ value: 'false' }, 'value'), false, 'and false to false');
    sandbox.closeForms();
  });

  check('"the one after" is offered only where a next value exists', () => {
    const { model } = build(GROUPED);
    eq(hasSuccessor(model(), 'integer'), true, 'integers count up');
    eq(hasSuccessor(model(), 'CourseId'), true, 'and so do scalar identifiers');
    eq(hasSuccessor(model(), 'boolean'), false, 'there is no value after true');
    eq(hasSuccessor(model(), 'CourseStatus'), false, 'and an enum is a set, not a sequence');

    const event = { properties: [{ name: 'flag', propertyType: 'boolean', isList: false }] };
    const offered = handlerValueChoices(model(), { valueType: 'boolean', isList: false }, event, 'set')
      .map(([, label]) => label);
    eq(offered.includes('flag'), true, 'the event field is offered');
    eq(handlerValueChoices(model(), { valueType: 'boolean', isList: false }, event, 'set')
      .some(([v]) => v.includes('successor')), false,
      'so the editor does not propose what validation would then refuse');
    eq(offered.includes('true') && offered.includes('false'), true,
      'it proposes the two values instead');
  });

  // Narrower than validation on purpose: a successor numbers something,
  // so it is offered to `set` an integer or a named value type, never a
  // plain string, never beside another verb.
  check('a successor is offered only to set a numbering', () => {
    const { model } = build(GROUPED);
    eq(offersSuccessor(model(), 'integer'), true, 'an integer counts');
    eq(offersSuccessor(model(), 'CourseId'), true, 'and so does a named scalar type');
    eq(offersSuccessor(model(), 'string'), false, 'a plain string does not, digits or not');
    eq(hasSuccessor(model(), 'string'), true, 'though validation still accepts one');

    const event = { properties: [
      { name: 'title', propertyType: 'string', isList: false },
      { name: 'count', propertyType: 'integer', isList: false },
    ] };
    const values = (valueType, operation) =>
      handlerValueChoices(model(), { valueType, isList: false }, event, operation).map(([v]) => v);
    const next = JSON.stringify({ successor: { eventProperty: 'count' } });
    eq(values('integer', 'set').includes(next), true, 'set an integer: offered');
    eq(values('integer', 'increment').includes(next), false, 'increment by it: not');
    eq(values('string', 'set').some((v) => v.includes('successor')), false, 'set a string: not');
  });

  check('an event field reads as its path once picked', () => {
    const { model } = build(GROUPED);
    const event = { properties: [{ name: 'courseId', propertyType: 'CourseId', isList: false }] };
    const choices = handlerValueChoices(model(), { valueType: 'CourseId', isList: false }, event, 'set');
    const sel = sandbox.pick(choices, choices[1][0], () => {});
    const groups = findAll(sel, (n) => n.tag === 'optgroup');
    eq(groups.map((g) => g.label), ['event', 'successor'], 'one heading per kind, even for a single row');
    eq(findAll(groups[1], (n) => n.tag === 'option').map(textOf), ['successor(event.data.courseId)'],
      'the option text is the whole token, for type-ahead and the native fallback');
    eq(findAll(groups[1], (n) => n.className === 'ctx').map(textOf), ['successor(event.data.', ')'],
      'with the context in spans the open list hides');
    eq(sandbox.operandWords({ successor: { eventProperty: 'courseId' } }),
      'successor(event.data.courseId)', 'and the rendered operand says the same');
  });

  check('a successor the editor no longer offers is still refused if written', () => {
    const { id } = build(GROUPED);
    let refused = null;
    try {
      sandbox.updateDefinition('projection-definition', id, 'StudentExists', {
        valueType: 'boolean', isList: false, initialValue: false,
        handlers: [{ event: 'StudentRegistered', operation: 'set',
          value: { successor: { eventProperty: 'studentId' } } }],
      });
    } catch (error) { refused = error.message; }
    // The write path takes it (only structure refuses there); the
    // advisory is where it is said.
    const said = sandbox.modelAdvisories(sandbox.projectState()[id])
      .filter((a) => a.name === 'StudentExists');
    eq(refused !== null || said.length > 0, true,
      'the editor and the checker agree, whichever one gets there first');
  });
}

// ---------------------------------------------------------------
// A scalar value type is compared and folded as what it wraps:
// `Hours` over an integer is ordered and decremented like one.
// ---------------------------------------------------------------
{
  const id = sandbox.createDcbModel('Value Type Probe');
  sandbox.applyModelSource(id, [
    'model "Value Type Probe"',
    'type Hours = integer',
    'type Note = string',
    'tag type DeveloperId = string',
    'enum Level { Junior, Senior }',
    'event HoursAllocated { tag developer: DeveloperId, requested: Hours }',
    'projection AvailableHours (tag developer: DeveloperId): Hours = 0 {',
    '  on HoursAllocated => decrement event.data.requested',
    '}',
    'command Allocate(developer: DeveloperId, requested: Hours) {',
    '  require AvailableHours(developer) >= requested else reject "Not enough hours"',
    '  emit HoursAllocated { developer, requested }',
    '}',
  ].join('\n'));
  const model = () => sandbox.projectState()[id];
  const scalar = (type) => ({ propertyType: type, isList: false });

  check('a value type is offered the predicates of the type it wraps', () => {
    eq(sandbox.predicatesForType(scalar('Hours'), model()), sandbox.predicatesForType(scalar('integer')), 'Hours, as an integer');
    eq(sandbox.predicatesForType(scalar('Note'), model()), sandbox.predicatesForType(scalar('string')), 'Note, as a string');
    eq(sandbox.predicatesForType(scalar('DeveloperId'), model()), ['equals', 'equalsAny'], 'an identifier: identity only');
    eq(sandbox.predicatesForType(scalar('Level'), model()), ['equals', 'equalsAny'], 'an enum: identity only');
  });

  check('and folded with its operations, stored and evaluated as written', () => {
    eq(sandbox.operationsFor(model(), { valueType: 'Hours' }), ['set', 'increment', 'decrement'], 'decrement on Hours');
    const body = lists(model()['command-definitions'].Allocate);
    eq(body.conditions[0].predicate, 'greaterThanOrEquals', 'the ordering, stored');
    eq(sandbox.modelAdvisories(model()).length, 0, 'advisory-clean');
  });
}

// ---------------------------------------------------------------
// `equalsAny` – the membership predicate across the pure UI layer.
// ---------------------------------------------------------------
{
  check('equalsAny is offered wherever equals is, and only for scalars', () => {
    eq(sandbox.predicatesForType({ propertyType: 'CourseStatus', isList: false }),
      ['equals', 'equalsAny'], 'identity types get both identity predicates');
    eq(sandbox.predicatesForType({ propertyType: 'string', isList: true }).includes('equalsAny'),
      false, 'a list left-hand side is not offered membership');
    eq(sandbox.rightHandExpectedType('equalsAny', { propertyType: 'CourseStatus', isList: false }),
      { propertyType: 'CourseStatus', isList: true }, 'the right side is a list of the left type');
  });

  check('an equalsAny rule reads as "is one of"', () => {
    const condition = {
      leftHandSide: { alias: 'course', property: 'status' },
      predicate: 'equalsAny',
      rightHandSide: [{ enumMember: 'Existent' }, 'x'],
    };
    eq(sandbox.conditionParts(condition).verb, 'is one of', 'the verb');
    eq(sandbox.conditionParts(condition).right, 'Existent, "x"', 'the entries, said in order');
    eq(sandbox.conditionParts({ ...condition, negate: true }).verb, 'is not one of', 'negated');
  });

  check('a touched, complete equalsAny rule is added by leaving it', () => {
    const { id, model } = build(GROUPED);
    sandbox.setActiveModelId(id);
    sandbox.state.slice = 'DefineCourse';
    sandbox.state.adder = 'rule';
    const count = lists(model()['command-definitions'].DefineCourse).conditions.length;
    sandbox.state.ruleDraft = {
      predicate: 'equalsAny', negate: false,
      left: JSON.stringify({ alias: 'course', property: 'status' }),
      right: '',
      rightEntries: [{ enumMember: 'NonExistent' }, { enumMember: 'Archived' }],
      rejection: 'Course is in the way',
      touched: true,
    };
    sandbox.ruleEditor(model(), sandbox.sliceOf(model(), 'DefineCourse'), null);
    sandbox.closeForms();
    const conditions = lists(model()['command-definitions'].DefineCourse).conditions;
    eq(conditions.length, count + 1, 'the rule landed without its button');
    eq(conditions[conditions.length - 1], {
      leftHandSide: { alias: 'course', property: 'status' },
      predicate: 'equalsAny',
      rightHandSide: [{ enumMember: 'NonExistent' }, { enumMember: 'Archived' }],
      rejection: 'Course is in the way',
    }, 'the checked members, as the list');
  });
}

// ---------------------------------------------------------------
// The merged step. "To decide, it looks at" and "It is only allowed
// if" are one step, and the reason is a rule about ownership: a read
// is not something anyone declares. It arrives with the rule,
// emission or chain that wanted it, and leaves with the last of them.
// These hold the seam where that is true – the write path – and the
// one gesture that now spans both halves.
// ---------------------------------------------------------------
{
  const { id, model } = build('course-schedules');   // Course Example (with schedules)
  sandbox.setActiveModelId(id);
  const command = (name) => lists(model()['command-definitions'][name]);

  check('the reasons a read is consulted, on the shipped models', () => {
    const refs = sandbox.bindingReferences(model(), command('RescheduleCourse'));
    eq([...refs.get('theirs')], ['rule'], 'a read a rule is about');
    eq([...refs.get('students')], ['chain'],
      'an intermediate hop, wanted only so the next read can be reached');
    const numbering = sandbox.bindingReferences(model(), command('DefineCourse'));
    eq([...numbering.get('courseNumbering')], ['emission', 'serialisation'],
      'a projection read whose value the event records, with no rule at all – and, taking no tags, '
      + 'one that serialises the command');
    // A tag straight off the payload asserts nothing about state and
    // keeps no read alive – which is why the shipped Unsubscribe does
    // not bind the student it never tests.
    eq(command('UnsubscribeStudentFromCourse').boundary.map((b) => b.alias), ['course'],
      'the course only – the student id is asserted by the caller');
  });

  check('no shipped command reads anything nothing consults', () => {
    for (const [name, body] of Object.entries(model()['command-definitions'])) {
      eq(sandbox.unreferencedBindings(model(), body), [],
        `${name} binds only what something looks at`);
    }
  });

  check('deleting the last rule about a read deletes the read, in one append', () => {
    const before = command('RescheduleCourse');
    eq(before.boundary.map((b) => b.alias), ['course', 'students', 'theirs'],
      'three reads, chained');
    const ruleIndex = before.conditions
      .findIndex((c) => c.leftHandSide && c.leftHandSide.alias === 'theirs');
    const revisionBefore = sandbox.logRevisionNow();
    sandbox.state.slice = 'RescheduleCourse';
    sandbox.patch('command-definition', 'RescheduleCourse', (b) => { b.conditions.splice(ruleIndex, 1); });
    const after = command('RescheduleCourse');
    // `theirs` went because its only rule went; `students` went with it
    // because `theirs` was the only thing that wanted it. The cascade is
    // transitive, and it is one event, not three.
    eq(after.boundary.map((b) => b.alias), ['course'],
      'the read and the hop that only served it both went');
    eq(sandbox.logRevisionNow() - revisionBefore, 1, 'one gesture, one append');
  });

  check('a read with another reason survives its rule being dropped', () => {
    // `course` in SubscribeStudentToCourse is read by a rule *and* is
    // where `others` gets its identifier from. Losing the rule leaves
    // the chain, so the read stays.
    const body = command('SubscribeStudentToCourse');
    const index = body.conditions.findIndex((c) => c.leftHandSide
      && c.leftHandSide.alias === 'student' && c.leftHandSide.property === 'exists');
    eq(index >= 0, true, 'the rule about the student is there to drop');
    sandbox.patch('command-definition', 'SubscribeStudentToCourse', (b) => {
      b.conditions.splice(index, 1);
    });
    eq(command('SubscribeStudentToCourse').boundary.map((b) => b.alias).includes('student'), true,
      'the student stays: `others` takes its identifier from it');
  });
}

{
  const { id, model } = build('course-schedules');   // its own copy: this one strips a command down
  sandbox.setActiveModelId(id);
  const command = (name) => lists(model()['command-definitions'][name]);

  check('removing a read takes the rules about it, and leaves the chain to dangle', () => {
    // `course` is the root of this command's chain: `students` draws
    // its identifier from it, and `theirs` from `students`. Removing it
    // takes its own rule with it – a rule whose subject is gone is not
    // a rule – but not the reads below, which the author can see and
    // repoint. They dangle, and the Problems panel says so.
    const before = command('RescheduleCourse');
    eq(before.boundary.map((b) => b.alias), ['course', 'students', 'theirs'], 'three, chained');
    const rulesAboutCourse = before.conditions
      .filter((c) => c.leftHandSide && c.leftHandSide.alias === 'course').length;
    eq(rulesAboutCourse > 0, true, 'and a rule about the one being removed');
    sandbox.state.slice = 'RescheduleCourse';
    sandbox.patch('command-definition', 'RescheduleCourse', (b) => {
      b.boundary = b.boundary.filter((x) => x.alias !== 'course');
      b.conditions = b.conditions.filter((c) => !(c.leftHandSide && c.leftHandSide.alias === 'course'));
    });
    const after = command('RescheduleCourse');
    eq(after.boundary.map((b) => b.alias), ['students', 'theirs'],
      'the reads below it stay – deleting a subtree nobody pointed at would narrow the boundary');
    eq(after.conditions.length, before.conditions.length - rulesAboutCourse, 'its rules went with it');
    eq(sandbox.modelAdvisories(model()).some((a) => a.name === 'RescheduleCourse'), true,
      'and the dangling identifier is reported rather than repaired behind the author');
  });

}

{
  const { id, model } = build(GROUPED);
  sandbox.setActiveModelId(id);
  const command = (name) => lists(model()['command-definitions'][name]);

  check('a rule brings its read with it, in a single append', () => {
    const before = command('ChangeCourseCapacity');
    const revisionBefore = sandbox.logRevisionNow();
    sandbox.state.slice = 'ChangeCourseCapacity';
    sandbox.state.adder = 'rule';
    // The step-level adder, opened on a read that does not exist yet:
    // another Course, identified by the id the payload carries.
    sandbox.state.ruleDraft = {
      predicate: 'equals', negate: false, target: 'group:Course', touched: true,
      left: JSON.stringify({ alias: 'course2', property: 'status' }),
      right: JSON.stringify({ enumMember: 'Existent' }), rejection: 'Other course is not active',
    };
    sandbox.ruleEditor(model(), sandbox.sliceOf(model(), 'ChangeCourseCapacity'), null);
    sandbox.closeForms();
    const after = command('ChangeCourseCapacity');
    eq(after.boundary.length, before.boundary.length + 1, 'the read landed');
    eq(after.boundary[after.boundary.length - 1], {
      alias: 'course2', group: 'Course', tags: { courseId: { parameterName: 'courseId' } },
    }, 'aliased apart from the course already bound, identified as picked');
    eq(after.conditions.length, before.conditions.length + 1, 'and the rule that wanted it');
    eq(sandbox.logRevisionNow() - revisionBefore, 1,
      'one append – a read stored without its rule would be pruned by its own write');
  });

  check('a read arriving from outside is reported, not silently dropped', () => {
    // What an agent writing a whole body, or a hand-written file, can
    // still produce. It bounds the append, so it stays until someone
    // edits this command – and says so meanwhile.
    addDefinition('command-definition', id, 'TouchCourse', {
      properties: [{ name: 'courseId', propertyType: 'CourseId', isOptional: false, isList: false }],
      boundary: [
        { alias: 'course', group: 'Course', tags: { courseId: { parameterName: 'courseId' } } },
        // A projection read: no rule names it, no emission takes its
        // value, and no tag is derived from it – the one
        // shape of read that really is consulted by nothing.
        { alias: 'spare', projection: 'CourseCapacity', arguments: { courseId: { parameterName: 'courseId' } } },
      ],
      conditions: [{
        leftHandSide: { alias: 'course', property: 'status' },
        predicate: 'equals', rightHandSide: { enumMember: 'Existent' },
      }],
      publishes: [{ name: 'CourseDefined', parameters: { courseId: { parameterName: 'courseId' } } }],
    });
    eq(command('TouchCourse').boundary.map((b) => b.alias), ['course', 'spare'],
      'added whole, kept whole – nothing is pruned on the way in');
    const advisory = sandbox.modelAdvisories(model())
      .find((a) => a.name === 'TouchCourse' && /nothing consults/.test(a.message));
    eq(!!advisory, true, 'and the Problems panel says which read that is');
    eq(/spare/.test(advisory.message), true, 'naming it');
    // The next edit is what drops it, which is what the advisory promised.
    sandbox.patch('command-definition', 'TouchCourse', (b) => { b.icon = '👆'; });
    eq(command('TouchCourse').boundary.map((b) => b.alias), ['course'],
      'the next edit removes it');
  });
}

// ---------------------------------------------------------------
// The rule wizard, end to end. A rule spans what used to be two steps,
// and asking all of it at once put five pickers in one row – so it is
// staged: what it is about, which of its values, what must be true.
// This drives the three questions the way a person does, and rebuilds
// a shipped command from an empty boundary to prove the merged step
// can still author everything the old two could.
// ---------------------------------------------------------------
{
  const { id, model } = build(GROUPED);
  sandbox.setActiveModelId(id);
  const cmd = () => lists(model()['command-definitions'].SubscribeStudentToCourse);
  const shipped = JSON.parse(JSON.stringify(cmd()));
  const slice = () => sandbox.sliceOf(model(), 'SubscribeStudentToCourse');

  // Answering advances; there is no Next to press. So this drives the
  // selects themselves – a stage that stopped revealing the next one
  // fails here rather than passing quietly, because the control it
  // needs would never be on screen.
  // `target` is the first answer: a read the command does not have yet
  // (`group:Course`), or one it already makes, by its alias
  // (`alias:course`).
  const addRule = ({ target, left, predicate, right, rightText, negate, rejection }) => {
    sandbox.state.adder = 'rule';
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '' };
    const paint = () => sandbox.stepDecision(model(), slice());
    const selects = () => findAll(paint(), (n) => n.tag === 'select');
    const draft = () => sandbox.state.ruleDraft;
    const valueQuestion = () => {
      const step = paint();
      eq(/Which of its values\?/.test(textOf(step)), true, 'the second question is on screen');
      // The property picker is the last control of the second question;
      // the third question's own pickers come after it only once it is
      // answered, which it is not yet.
      const all = findAll(step, (n) => n.tag === 'select');
      return all[all.length - 1];
    };

    if (target) {
      // Nothing is pre-picked, or the row would answer its own first
      // question and put every control on screen at once.
      eq(draft().target || '', '', 'the first question opens unanswered');
      eq(selects().length, 1, 'and it is the only one on screen');
      selects()[0].onchange({ target: { value: target } });
    }
    valueQuestion().onchange({ target: { value: left } });
    eq(/What must be true of it\?/.test(textOf(paint())), true,
      'answering that revealed the third question – no Next was pressed');
    draft().predicate = predicate;
    if (negate) draft().negate = true;
    if (right !== undefined) draft().right = right;
    if (rightText !== undefined) { draft().right = ' literal'; draft().rightText = rightText; }
    // The last question, once there is a rule: what it is refused with.
    eq(/Refused with/.test(textOf(paint())), true, 'the message is asked for');
    draft().rejection = rejection;
    paint();
    const button = findAll(paint(), (n) => n.tag === 'button' && textOf(n) === 'Add rule')[0];
    if (!button) throw new Error('no "Add rule" button on screen');
    button.onclick();
  };

  check('the first question is asked on its own – two pickers, not five', () => {
    sandbox.state.slice = 'SubscribeStudentToCourse';
    updateDefinition('command-definition', id, 'SubscribeStudentToCourse', {
      ...cmd(), boundary: [], conditions: [],
    });
    sandbox.state.adder = 'rule';
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '' };
    const step = sandbox.stepDecision(model(), slice());
    eq(findAll(step, (n) => n.tag === 'select').length, 1,
      'one question, unanswered – nothing else is on screen yet');
    eq(/What is this rule about\?/.test(textOf(step)), true, 'asked as a question');
    // Answering it is what reveals the next: the row never asks for a
    // Next to be pressed.
    findAll(step, (n) => n.tag === 'select')[0].onchange({ target: { value: 'group:Course' } });
    const after = sandbox.stepDecision(model(), slice());
    eq(findAll(after, (n) => n.tag === 'select').length, 3,
      'what it is about, where its id comes from, and which of its values');
    sandbox.closeForms();
  });

  check('a command is authored through the wizard, rule for rule', () => {
    const A = (alias, property) => JSON.stringify({ alias, property });
    // Two rules that each bring a read with them, then three more about
    // reads that already exist – including one whose two sides are the
    // same read, and one compared against a number nobody declared.
    addRule({ target: 'group:Course', left: A('course', 'status'),
      predicate: 'equals', right: JSON.stringify({ enumMember: 'Existent' }), rejection: 'Course is not active' });
    addRule({ target: 'group:Student', left: A('student', 'exists'),
      predicate: 'isTrue', rejection: 'Student is not registered' });
    addRule({ target: 'alias:course', left: A('course', 'subscriptionCount'),
      predicate: 'lessThan', right: A('course', 'capacity'), rejection: 'Course is full' });
    addRule({ target: 'alias:course', left: A('course', 'subscribedStudentIds'),
      predicate: 'contains', right: JSON.stringify({ parameterName: 'studentId' }), negate: true,
      rejection: 'Student is already subscribed' });
    addRule({ target: 'alias:student', left: A('student', 'subscriptionCount'),
      predicate: 'lessThan', rightText: '10', rejection: 'Student is subscribed to too many courses' });

    eq(cmd().boundary, shipped.boundary,
      'the reads the rules brought with them are the reads the model ships');
    eq(cmd().conditions, shipped.conditions, 'and so are the rules, in order');
  });

}

// ---------------------------------------------------------------
// A model with no group at all states its rules over projections: the
// first question offers every one, a value for each of its tags is asked
// beside it, and the rule reads it in place – `Label(documentId)`.
// ---------------------------------------------------------------
{
  const id = sandbox.createDcbModel('Group Free Probe');
  sandbox.setActiveModelId(id);
  sandbox.applyModelSource(id, [
    'model "Group Free Probe"',
    'tag type DocumentId = string',
    'tag type FolderId = string',
    'event Labelled { tag documentId: DocumentId, label: string }',
    'event Done { tag documentId: DocumentId }',
    'projection Label (tag documentId: DocumentId): string = "" {',
    '  on Labelled => set event.data.label',
    '}',
    'projection DoneCount (tag documentId: DocumentId): integer = 0 {',
    '  on Done => increment 1',
    '}',
    'projection FolderSize (tag folderId: FolderId): integer = 0 {}',
    'command Finish(documentId: DocumentId) {',
    '  emit Done { documentId }',
    '}',
  ].join('\n'));
  const model = () => projectState()[id];
  const slice = () => sandbox.sliceOf(model(), 'Finish');
  const paint = () => sandbox.stepDecision(model(), slice());
  const selects = () => findAll(paint(), (n) => n.tag === 'select');

  check('with no group, the first question offers the projections it can reach', () => {
    sandbox.state.slice = 'Finish';
    sandbox.state.adder = 'rule';
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '' };
    const values = findAll(selects()[0], (n) => n.tag === 'option').map((n) => n.value);
    // Every one is reachable: a value for each of its tags is asked
    // beside it, and a new input can bring one the command lacks.
    eq(values.includes('projection:Label'), true, 'Label');
    eq(values.includes('projection:DoneCount'), true, 'DoneCount');
    eq(values.includes('projection:FolderSize'), true, 'even one nothing moves');
    sandbox.closeForms();
  });

  check('a rule about a projection is written through the same three questions', () => {
    sandbox.state.slice = 'Finish';
    sandbox.state.adder = 'rule';
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '' };
    selects()[0].onchange({ target: { value: 'projection:Label' } });
    // The argument is picked for it, and a projection has one value, so
    // the second question has answered itself.
    eq(/What must be true of it\?/.test(textOf(paint())), true, 'straight to the test');
    eq(/Which of its values\?/.test(textOf(paint())), false, 'one value: the question is not asked');
    sandbox.state.ruleDraft.right = ' literal';
    sandbox.state.ruleDraft.rightText = 'foo';
    sandbox.state.ruleDraft.rejection = 'Label is not foo';
    const button = findAll(paint(), (n) => n.tag === 'button' && textOf(n) === 'Add rule')[0];
    button.onclick();
    const body = lists(model()['command-definitions'].Finish);
    // Read in place (8.0): no alias is invented, the rule names the read.
    eq(body.boundary, [], 'no binding');
    eq(body.conditions, [{
      leftHandSide: { projection: 'Label', tags: { documentId: { parameterName: 'documentId' } } },
      predicate: 'equals', rightHandSide: 'foo', rejection: 'Label is not foo',
    }], 'the rule reads Label by the command\'s own document id');
    eq(advisedOtherwise(model()).length, 0, 'advisory-clean');
  });

  check('a tag nothing in scope can fill brings a new input with the rule', () => {
    sandbox.state.slice = 'Finish';
    sandbox.state.adder = 'rule';
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '' };
    selects()[0].onchange({ target: { value: 'projection:FolderSize' } });
    const tagPicker = selects()[1];
    eq(findAll(tagPicker, (n) => n.tag === 'option').map((n) => [n.value, textOf(n)]),
      [[' new', '+ new input folder id']], 'Finish holds no folder id, so a new input is the offer');
    sandbox.state.ruleDraft.right = ' literal';
    sandbox.state.ruleDraft.rightText = '100';
    sandbox.state.ruleDraft.predicate = 'lessThan';
    sandbox.state.ruleDraft.rejection = 'Folder is full';
    findAll(paint(), (n) => n.tag === 'button' && textOf(n) === 'Add rule')[0].onclick();
    const body = lists(model()['command-definitions'].Finish);
    eq(body.properties.map((p) => [p.name, p.propertyType]), [['documentId', 'DocumentId'], ['folderId', 'FolderId']],
      'the input it needed, named after the tag');
    eq(body.conditions[body.conditions.length - 1].leftHandSide,
      { projection: 'FolderSize', tags: { folderId: { parameterName: 'folderId' } } }, 'and the read gives it');
    const finish = sandbox.deepClone(body);
    finish.properties.pop();
    finish.conditions.pop();
    updateDefinition('command-definition', id, 'Finish', finish);
  });

  check('the first question asks no name; a stored read is named afterwards, and unnamed again', () => {
    const shipped = lists(model()['command-definitions'].Finish);
    const addAbout = (target, rejection) => {
      sandbox.state.slice = 'Finish';
      sandbox.state.adder = 'rule';
      sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '' };
      selects()[0].onchange({ target: { value: target } });
      eq(findAll(paint(), (n) => /\bread-alias\b/.test(n.className || '')).length, 0, 'no alias field in the wizard');
      Object.assign(sandbox.state.ruleDraft,
        { predicate: 'lessThan', right: ' literal', rightText: '5', rejection });
      findAll(paint(), (n) => n.tag === 'button' && textOf(n) === 'Add rule')[0].onclick();
    };
    const body = () => lists(model()['command-definitions'].Finish);
    const added = () => body().conditions.slice(shipped.conditions.length).map((c) => c.leftHandSide);
    const read = { projection: 'DoneCount', tags: { documentId: { parameterName: 'documentId' } } };
    const n = shipped.conditions.length;

    addAbout('projection:DoneCount', 'Done too often');
    addAbout('projection:DoneCount', 'Done far too often');
    eq(body().boundary, [], 'read in place, twice');
    eq(added(), [read, read], 'the same spelling');

    // Selected, the rule offers the alias; the field takes the read's
    // name in the sentence.
    sandbox.state.slice = 'Finish';
    const row = findAll(paint(), (x) => x.attributes && x.attributes['data-key'] === 'rule:' + n)[0];
    const addAlias = findAll(row, (x) => x.tag === 'button' && textOf(x) === 'Add alias');
    eq(addAlias.length, 1, 'one read in place, one button');
    addAlias[0].onclick();
    eq(sandbox.state.aliasing, { row: 'rule:' + n, key: JSON.stringify(sandbox.canonicalOperand(read)) }, 'naming it');
    const field = () => findAll(paint(), (x) => /\bread-alias\b/.test(x.className || ''))[0];
    eq(field().attributes.placeholder, 'doneCount', 'a name suggested');
    for (const taken of ['documentId', '1st', 'true']) {
      field().onkeydown({ key: 'Enter', target: { value: taken }, preventDefault() {} });
      eq(body().boundary, [], `"${taken}" is refused`);
    }
    field().onkeydown({ key: 'Enter', target: { value: 'done count' }, preventDefault() {} });
    eq(body().boundary, [{ alias: 'doneCount', ...read }], 'bound under the name given, camel-cased');
    eq(added(), [{ alias: 'doneCount' }, { alias: 'doneCount' }], 'every rule reading it now names it');
    eq(sandbox.state.aliasing, null, 'the field closes');

    // The rules follow the reads, in one card, each with its message
    // set off as the code view's `else`.
    const cards = findAll(paint(), (n) => /\bcard\b/.test(n.className || ''));
    eq(cards.map((n) => n.className), ['card projection', 'card rule'], 'the read, then the rules');
    eq(/ – else \u201cDone too often\u201d/.test(textOf(cards[1])), true, 'the message after "else"');
    eq(/Can be refused with/.test(textOf(paint())), false, 'and no list of them besides');

    // And back: the read card takes the name away again.
    const remove = findAll(cards[0], (n) => n.tag === 'button' && textOf(n) === 'Remove alias')[0];
    remove.onclick();
    eq(body().boundary, [], 'no binding');
    eq(added(), [read, read], 'read in place again');

    updateDefinition('command-definition', id, 'Finish', shipped);
  });

  check('a projection read in place is never asked which of its values, reopened', () => {
    // Reopened, the picker would list every read's values – the rule
    // is about the one it names.
    sandbox.state.slice = 'Finish';
    sandbox.state.editRule = 0;
    sandbox.state.ruleDraft = {
      predicate: 'equals', negate: false,
      left: JSON.stringify({ projection: 'Label', tags: { documentId: { parameterName: 'documentId' } } }),
      right: ' literal', rightText: 'foo',
    };
    eq(/Which of its values\?/.test(textOf(paint())), false, 'an existing rule, opened');
    eq(/What must be true of it\?/.test(textOf(paint())), true, 'opens whole otherwise');
    sandbox.closeForms();
  });

  // State changes, the same way: an event that moves a projection
  // says so, and the change adder sets one.
  const changes = () => sandbox.stepChanges(model(), slice());
  check('the state changes name the projections an event moves', () => {
    sandbox.state.slice = 'Finish';
    const step = changes();
    eq(/Done count/.test(textOf(step)), true, 'DoneCount counts Done');
    eq(/Changes nothing we know/.test(textOf(step)), false, 'so it is not nothing');
  });

  check('a change to a projection is recorded, and opened again, from the step', () => {
    sandbox.state.slice = 'Finish';
    sandbox.state.adder = 'chg:Done';
    sandbox.state.changeDraft = null;
    const targets = findAll(findAll(changes(), (n) => n.tag === 'select')[0], (n) => n.tag === 'option')
      .map((n) => n.value);
    const label = JSON.stringify({ projection: 'Label' });
    eq(targets.includes(label), true, 'a projection is a target');
    eq(targets.includes(JSON.stringify({ projection: 'DoneCount' })), true, 'one already moved by it too');
    eq(targets.includes(' new'), false, 'no "+ New…" door among the targets');
    Object.assign(sandbox.state.changeDraft, { target: label, value: ' literal', valueText: 'done', touched: true });
    findAll(changes(), (n) => n.tag === 'button' && textOf(n) === '+ Record a change')[0].onclick();
    eq(model()['projection-definitions'].Label.handlers.find((x) => x.event === 'Done'),
      { event: 'Done', operation: 'set', value: 'done' }, 'the handler it wrote');
    eq(/Label tagged document id set "done"/.test(textOf(changes())), true,
      'said with the read it moves – the document id this command was given');

    const editOf = (row) => findAll(row, (n) => n.tag === 'button' && textOf(n) === 'Edit');
    const rows = findAll(changes(), (n) => n.tag === 'div' && editOf(n).length === 1 && /^Label/.test(textOf(n)));
    editOf(rows[rows.length - 1])[0].onclick();
    eq([sandbox.state.changeDraft.target, sandbox.state.changeDraft.operation],
      [label, 'set'], 'Edit opens it on the projection');
    sandbox.closeForms();
  });

  // FolderSize is tagged by a FolderId, and no event here carries one:
  // no event can reach it, so none is offered to move it.
  const readFolder = () => {
    const body = lists(model()['command-definitions'].Finish);
    body.boundary.push({ alias: 'folder', projection: 'FolderSize', tags: { folderId: { tagType: 'FolderId', tagValue: 'f1' } } });
    body.conditions.push({ leftHandSide: { alias: 'folder' }, predicate: 'lessThan', rightHandSide: 100, rejection: 'Folder is full' });
    updateDefinition('command-definition', id, 'Finish', body);
  };
  check('an event that reaches none of a projection\'s reads is not offered to move it', () => {
    readFolder();
    sandbox.state.slice = 'Finish';
    sandbox.state.adder = 'chg:Done';
    sandbox.state.changeDraft = null;
    const options = findAll(findAll(changes(), (n) => n.tag === 'select')[0], (n) => n.tag === 'option');
    eq(options.some((n) => n.value === JSON.stringify({ projection: 'FolderSize' })), false,
      'Done carries no folder id');
    eq(options.filter((n) => n.value === JSON.stringify({ projection: 'Label' })).map(textOf),
      ['Label tagged document id'], 'and a target says which read');
    sandbox.closeForms();

    // The projection's own editor offers every event: one that carries
    // none of its tags is an advisory on the projection, said there.
    store.set('dcb-playground:experimental', 'on');
    const offered = (name) => {
      const body = sandbox.projectionDraftFrom(model()['projection-definitions'][name]);
      body.handlers.push({ event: '', operation: 'set', value: '' });
      sandbox.state.projDraft = { name, body };
      sandbox.state.projTab = 'definition';
      sandbox.state.view = 'projections';
      const main = sandbox.document.createElement('div');
      sandbox.renderProjections(model(), main);
      const select = findAll(main, (n) => n.tag === 'select'
        && findAll(n, (o) => o.tag === 'option' && o.value === 'Done' && !('selected' in o.attributes)).length
          + findAll(n, (o) => o.tag === 'option' && o.value === 'Labelled').length > 0);
      return select.length;
    };
    eq(offered('Label') > 0, true, 'Label');
    eq(offered('FolderSize') > 0, true, 'and FolderSize – the advisory, not the picker, says Done misses it');
    sandbox.state.projDraft = null;
  });

  check('a handler its tags never reach is an advisory on the projection, not a silent no-op', () => {
    const before = model()['projection-definitions'].FolderSize;
    sandbox.updateDefinition('projection-definition', id, 'FolderSize',
      { ...before, handlers: [{ event: 'Done', operation: 'increment', value: 1 }] });
    const found = sandbox.modelAdvisories(model()).filter((a) => a.name === 'FolderSize');
    eq(found.length, 1, 'reported once, on the projection');
    eq(/is tagged by FolderId, but "Done", which it handles, is tagged by no FolderId/.test(found[0].message),
      true, found[0].message);
    eq(/Folder size increment 1 – not for reads tagged Folder id: Done is tagged by none/.test(textOf(changes())), true,
      'and the change row says so where it sits');
    sandbox.updateDefinition('projection-definition', id, 'FolderSize', before);
  });
}

// ---------------------------------------------------------------
// Two projections compared: "the developer's seniority is at least the
// project's required seniority". Rules read projections in place, so a
// projection nothing reads yet has to be on the right side's list as a
// read of its own, or no rule could ever compare two.
// ---------------------------------------------------------------
{
  const id = sandbox.createDcbModel('Projection Comparison Probe');
  sandbox.setActiveModelId(id);
  sandbox.applyModelSource(id, [
    'model "Projection Comparison Probe"',
    'tag type ProjectId = string',
    'tag type DeveloperId = string',
    'event ProjectDefined { tag projectId: ProjectId, seniority: integer }',
    'event DeveloperHired { tag developerId: DeveloperId, seniority: integer }',
    'event Assigned { tag projectId: ProjectId, tag developerId: DeveloperId }',
    'projection RequiredSeniority (tag projectId: ProjectId): integer = 0 {',
    '  on ProjectDefined => set event.data.seniority',
    '}',
    'projection DeveloperSeniority (tag developerId: DeveloperId): integer = 0 {',
    '  on DeveloperHired => set event.data.seniority',
    '}',
    'command Assign(projectId: ProjectId, developerId: DeveloperId) {',
    '  emit Assigned { projectId, developerId }',
    '}',
  ].join('\n'));
  const model = () => projectState()[id];
  const cmd = () => lists(model()['command-definitions'].Assign);
  const paint = () => sandbox.stepDecision(model(), sandbox.sliceOf(model(), 'Assign'));
  const required = { projection: 'RequiredSeniority', tags: { projectId: { parameterName: 'projectId' } } };

  check('a projection nothing reads yet is on the right side, read in place', () => {
    sandbox.state.slice = 'Assign';
    sandbox.state.adder = 'rule';
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '', target: 'projection:DeveloperSeniority' };
    paint();
    const draft = sandbox.state.ruleDraft;
    draft.predicate = 'greaterThanOrEquals';
    const right = findAll(paint(), (n) => n.tag === 'select').pop();
    const offered = findAll(right, (n) => n.tag === 'option').map((n) => n.value);
    eq(offered.includes(JSON.stringify(required)), true, 'the project\'s required seniority');
    eq(offered.some((v) => /DeveloperSeniority/.test(v)), false, 'not the read the rule is about');
    draft.right = JSON.stringify(required);
    draft.rejection = 'Developer is too junior';
    findAll(paint(), (n) => n.tag === 'button' && textOf(n) === 'Add rule')[0].onclick();
    eq(cmd().conditions, [{
      leftHandSide: { projection: 'DeveloperSeniority', tags: { developerId: { parameterName: 'developerId' } } },
      predicate: 'greaterThanOrEquals', rightHandSide: required, rejection: 'Developer is too junior',
    }], 'both sides read in place');
    eq(cmd().boundary || [], [], 'no binding stored');
  });

  const seniority = { projection: 'DeveloperSeniority', tags: { developerId: { parameterName: 'developerId' } } };

  check('a read in place reads as a call: the name, then its values in brackets', () => {
    eq(sandbox.operandWords(seniority), 'Developer seniority (developer id)', 'one tag');
    eq(sandbox.operandWords({ projection: 'DeveloperSeniority' }), 'Developer seniority', 'none: no brackets');
    eq(sandbox.operandWords({ projection: 'P', tags: { a: { parameterName: 'a' }, b: { tagType: 'B', tagValue: 'x' } },
      arguments: { limit: 3 } }), 'P (a, B("x"), limit = 3)', 'tags, a literal as its text, then arguments');
    const chip = sandbox.opRef(seniority);
    eq(textOf(findAll(chip, (n) => /\bread-name\b/.test(n.className || ''))[0]), 'Developer seniority', 'the name, set apart');
    const tag = findAll(chip, (n) => /\bref\b/.test(n.className || ''))[0];
    eq(textOf(tag), 'developer id', 'the tag, a reference of its own');
    eq(typeof tag.onmouseenter, 'function', 'that lights up on hover');
    eq(sandbox.sourceKey(seniority.tags.developerId), 'param:developerId', 'the input it came from');
  });

  check('a rule left without a message is refused with what it requires', () => {
    const derive = (condition) => sandbox.derivedRejection(model(), cmd(), condition);
    eq(derive({ leftHandSide: seniority, predicate: 'greaterThanOrEquals', rightHandSide: required }),
      'Developer seniority must be at least Required seniority', 'reads in place, without their tags');
    eq(derive({ leftHandSide: seniority, predicate: 'equals', negate: true, rightHandSide: 3 }),
      'Developer seniority must not be 3', 'negated');
    eq(derive({ leftHandSide: seniority, predicate: 'equalsAny', rightHandSide: [1, 2] }),
      'Developer seniority must be one of 1, 2', 'a literal list');
    eq(derive({ leftHandSide: { parameterName: 'projectId' }, predicate: 'startsWith', rightHandSide: 'p-' }),
      'Project id must start with "p-"', 'a verb of its own');
    eq(derive({ leftHandSide: { parameterName: 'projectId' }, predicate: 'contains', negate: true, rightHandSide: 'x' }),
      'Project id must not contain "x"', 'a denied one');
    eq(derive({ leftHandSide: { parameterName: 'projectId' }, predicate: 'equals', rightHandSide: 'x'.repeat(300) }).length,
      200, 'never longer than a message may be');
  });

  check('editing a rule derives its message afresh, unless the author wrote it', () => {
    const shipped = sandbox.deepClone(cmd());
    const withRules = sandbox.deepClone(shipped);
    const rule = { leftHandSide: seniority, predicate: 'greaterThan', rightHandSide: 0 };
    withRules.conditions = [
      { ...rule, rejection: 'Developer seniority must be more than 0' },
      { ...rule, rejection: 'Too junior' },
    ];
    updateDefinition('command-definition', id, 'Assign', withRules);
    sandbox.state.slice = 'Assign';
    const edit = (i) => {
      sandbox.state.sel = 'rule:' + i;
      const row = findAll(paint(), (x) => x.attributes && x.attributes['data-key'] === 'rule:' + i)[0];
      findAll(row, (x) => x.tag === 'button' && textOf(x) === 'Edit')[0].onclick();
      return sandbox.state.ruleDraft;
    };
    eq(edit(0).rejection, undefined, 'derived: opened empty');
    sandbox.closeForms();
    eq(edit(1).rejection, 'Too junior', 'written: kept');
    sandbox.closeForms();
    updateDefinition('command-definition', id, 'Assign', shipped);
  });

  check('an alias is put back in place only while every use is its whole value', () => {
    const body = {
      boundary: [{ alias: 'senior', ...seniority }],
      steps: [{ condition: { leftHandSide: { alias: 'senior' }, predicate: 'greaterThan', rightHandSide: 0 }, rejection: 'r' }],
    };
    eq(sandbox.aliasInlinable(body, 'senior'), true, 'a rule about its value');
    const viaProperty = sandbox.deepClone(body);
    viaProperty.steps.push({ condition: { leftHandSide: { alias: 'senior', property: 'level' }, predicate: 'isNotEmpty' }, rejection: 'r' });
    eq(sandbox.aliasInlinable(viaProperty, 'senior'), false, 'not with a property of it read');
    const asTag = sandbox.deepClone(body);
    asTag.boundary.push({ alias: 'other', projection: 'RequiredSeniority', tags: { projectId: { alias: 'senior' } } });
    eq(sandbox.aliasInlinable(asTag, 'senior'), false, 'nor with another read tagged by it');
    sandbox.inlineAliasedRead(body, 'senior');
    eq(body, { boundary: [], steps: [{ condition: { leftHandSide: seniority, predicate: 'greaterThan', rightHandSide: 0 }, rejection: 'r' }] },
      'back in place');
  });
}

// ---------------------------------------------------------------
// Membership in data, asked about the one value: "seniority is one of
// the project's required seniorities". The schema has one shape for it
// – the list `contains` the value – so the wizard writes that, sides
// swapped, the way the code view reads `x in xs`, and opens it again
// as it was asked.
// ---------------------------------------------------------------
{
  const id = sandbox.createDcbModel('Membership Probe');
  sandbox.setActiveModelId(id);
  sandbox.applyModelSource(id, [
    'model "Membership Probe"',
    'tag type ProjectId = string',
    'tag type EmployeeId = string',
    'enum Seniority { Junior, Senior }',
    'event ProjectDefined { tag projectId: ProjectId, requiredSeniority: Seniority[] }',
    'event EmployeeHired { tag employeeId: EmployeeId, seniority: Seniority }',
    'event Assigned { tag projectId: ProjectId, tag employeeId: EmployeeId }',
    'group Project (tag projectId: ProjectId) {',
    '  projection requiredSeniority: Seniority[] = [] {',
    '    on ProjectDefined => set event.data.requiredSeniority',
    '  }',
    '}',
    'group Employee (tag employeeId: EmployeeId) {',
    '  projection seniority: Seniority = Junior {',
    '    on EmployeeHired => set event.data.seniority',
    '  }',
    '}',
    'command Assign(projectId: ProjectId, employeeId: EmployeeId, wanted: Seniority[]) {',
    '  alias project = Project(projectId)',
    '  alias employee = Employee(employeeId)',
    '  require employee.seniority in project.requiredSeniority',
    '    else reject "Project does not need that seniority"',
    '  emit Assigned { projectId, employeeId }',
    '}',
  ].join('\n'));
  const model = () => projectState()[id];
  const cmd = () => lists(model()['command-definitions'].Assign);
  const slice = () => sandbox.sliceOf(model(), 'Assign');
  const paint = () => sandbox.stepDecision(model(), slice());
  const A = (alias, property) => JSON.stringify({ alias, property });
  const P = (parameterName) => JSON.stringify({ parameterName });

  check('"is one of" takes a list held in data, and stores it as contains', () => {
    eq(cmd().conditions, [{ leftHandSide: { alias: 'project', property: 'requiredSeniority' }, predicate: 'contains',
      rightHandSide: { alias: 'employee', property: 'seniority' }, rejection: 'Project does not need that seniority' }],
      'the code view\'s `x in xs`');
    sandbox.state.slice = 'Assign';
    sandbox.state.adder = 'rule';
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '', target: 'alias:employee' };
    const draft = () => sandbox.state.ruleDraft;
    draft().left = A('employee', 'seniority');
    draft().predicate = 'equalsAny';
    draft().negate = true;
    const lists = () => findAll(paint(), (n) => n.tag === 'select').pop();
    const offered = findAll(lists(), (n) => n.tag === 'option').map((n) => n.value);
    eq(offered, ['', P('wanted'), A('project', 'requiredSeniority')], 'the lists of seniorities in scope');
    eq(/Junior/.test(textOf(paint())), true, 'members to tick until a list is picked');
    lists().onchange({ target: { value: P('wanted') } });
    eq(/Junior/.test(textOf(paint())), false, 'a list picked: nothing to tick');
    draft().rejection = 'Seniority is not wanted';
    findAll(paint(), (n) => n.tag === 'button' && textOf(n) === 'Add rule')[0].onclick();
    eq(cmd().conditions[1], { leftHandSide: { parameterName: 'wanted' }, predicate: 'contains',
      rightHandSide: { alias: 'employee', property: 'seniority' }, negate: true, rejection: 'Seniority is not wanted' },
      'stored with the sides swapped');
  });

  check('a payload list containing a read value opens as it was asked', () => {
    const opened = sandbox.draftFromCondition(cmd().conditions[1]);
    eq([opened.left, opened.predicate, opened.negate, opened.rightList],
      [A('employee', 'seniority'), 'equalsAny', true, P('wanted')], 'is not one of wanted');
    const asStored = sandbox.draftFromCondition(cmd().conditions[0]);
    eq([asStored.left, asStored.predicate, asStored.right],
      [A('project', 'requiredSeniority'), 'contains', A('employee', 'seniority')],
      'a read list is a rule\'s subject already, and opens as stored');

    // Saved unchanged, the reopened rule is the rule it was.
    sandbox.state.slice = 'Assign';
    sandbox.state.editRule = 1;
    sandbox.state.ruleDraft = opened;
    findAll(paint(), (n) => n.tag === 'button' && textOf(n) === 'Save')[0].onclick();
    eq(cmd().conditions[1], { leftHandSide: { parameterName: 'wanted' }, predicate: 'contains',
      rightHandSide: { alias: 'employee', property: 'seniority' }, negate: true, rejection: 'Seniority is not wanted' },
      'saved back as stored');
  });
}


{
  const { id, model } = build(GROUPED);   // its own copy: this one strips a group down
  sandbox.setActiveModelId(id);
  const slice = () => sandbox.sliceOf(model(), 'SubscribeStudentToCourse');

  // The bug this guards: what is on screen is derived from what has
  // been answered, never accumulated by the act of answering. Gate a
  // question on a change event instead, and a group with exactly one
  // projection deadlocks – its only projection is filled in for you, so
  // a `<select>` already showing it fires nothing when you pick it, and
  // there is no event left to advance on.
  check('a group with one projection does not strand the wizard', () => {
    sandbox.moveProjectionOutOfGroup(id, 'Student.exists');
    eq(sandbox.groupProjections(model()['group-definitions'].Student).map((p) => p.name),
      ['subscriptionCount'], 'one projection left in Student');
    sandbox.state.slice = 'SubscribeStudentToCourse';
    sandbox.state.adder = 'rule';
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '' };
    const paint = () => sandbox.stepDecision(model(), slice());
    paint();
    findAll(paint(), (n) => n.tag === 'select')[0]
      .onchange({ target: { value: 'group:Student' } });
    const step = paint();
    // The only projection is the answer, so the question after it is
    // already there – no second pick, and nothing to get stuck on.
    // `student2`, because this command already reads a student – the
    // picker offered "another Student…", which is a different instance.
    eq(sandbox.state.ruleDraft.left,
      JSON.stringify({ alias: 'student2', property: 'subscriptionCount' }),
      'its one projection answered the second question by itself');
    eq(/What must be true of it\?/.test(textOf(step)), true,
      'so the third question is on screen without another event');
    eq(findAll(step, (n) => n.tag === 'button').some((b) => textOf(b) === 'Add rule'), true,
      'and the rule can actually be written');
    sandbox.closeForms();
  });

}

// ---------------------------------------------------------------
// Rules reorder by drag, within the card of the read they are about.
// Order is meaning – the first failing rule is the refusal – so the
// drop rewrites `conditions`, and only among one alias's rules.
// ---------------------------------------------------------------
{
  check('moveAgainst lands an entry against either edge of another', () => {
    const move = (from, to, before) => {
      const list = ['a', 'b', 'c', 'd'];
      const at = sandbox.moveAgainst(list, from, to, before);
      return list.join('') + at;
    };
    eq(move(3, 0, true), 'dabc0', 'up, before');
    eq(move(0, 2, false), 'bcad2', 'down, after');
    eq(move(0, 2, true), 'bacd1', 'down, before');
    eq(move(2, 0, false), 'acbd1', 'up, after');
  });

  const { id, model } = build(GROUPED);
  sandbox.setActiveModelId(id);
  const command = 'SubscribeStudentToCourse';
  const lefts = () => lists(model()['command-definitions'][command]).conditions
    .map((c) => c.leftHandSide.alias + '.' + c.leftHandSide.property);
  const rows = () => {
    sandbox.state.slice = command;
    const step = sandbox.stepDecision(model(), sandbox.sliceOf(model(), command));
    return findAll(step, (n) => /\brule-row\b/.test(n.className || ''));
  };

  // A drag, as the pointer would make it: the grip on rule `from`,
  // released over the lower half of rule `to` (or the upper half,
  // `before`). `elementFromPoint` answers with the row under the
  // pointer, the way the browser would.
  const drag = (from, to, before) => {
    const all = rows();
    const at = (i) => all.find((n) => n.attributes['data-rule'] === i);
    const grip = findAll(at(from), (n) => /\bgrip\b/.test(n.className || ''))[0];
    const target = at(to);
    const row = target && {
      getAttribute: (k) => String(target.attributes[k]),
      getBoundingClientRect: () => ({ top: 0, height: 10 }),
      classList: { add() {}, remove() {}, toggle() {} },
    };
    sandbox.document.elementFromPoint = () => ({ closest: () => row || null });
    const e = {
      button: 0, pointerId: 1, clientX: 0, clientY: before ? 2 : 8,
      preventDefault() {}, stopPropagation() {},
      currentTarget: { setPointerCapture() {}, closest: () => ({ classList: { add() {}, remove() {} } }) },
    };
    grip.onpointerdown(e);
    grip.onpointermove(e);
    grip.onpointerup(e);
  };

  check('every rule carries a grip, in the order they are checked', () => {
    const all = rows();
    eq(all.length, 5, 'three about the course, two about the student – one card');
    eq(all.every((n) => findAll(n, (m) => /\bgrip\b/.test(m.className || '')).length === 1), true,
      'one grip each');
    eq(all.map((n) => n.attributes['data-rule']), [0, 1, 2, 3, 4], 'each by its place in conditions');
  });

  check('dropping a rule above another moves it there, whatever read it is about', () => {
    const before = lefts();
    eq(before[4].startsWith('student.') && before[0].startsWith('course.'), true,
      'a student rule, dropped above a course rule');
    sandbox.state.sel = 'rule:4';
    drag(4, 0, true);
    eq(lefts(), [before[4], ...before.slice(0, 4)], 'the rules in their new order');
    eq(sandbox.state.sel, 'rule:0', 'the open row follows the rule it showed');
  });

  check('a drop outside the rules does nothing', () => {
    const before = lefts();
    drag(0, undefined, true);
    eq(lefts(), before, 'conditions unchanged');
  });
}

// ---------------------------------------------------------------
// A folded scenario card unfolds from anywhere on its row – not only
// from its name – and not from the actions at its right.
// ---------------------------------------------------------------
{
  const { id, model } = build(GROUPED);
  sandbox.setActiveModelId(id);
  // Nothing has happened, so the subscription is refused – any
  // scenario will do; what is under test is its row.
  const scenario = {
    command: 'SubscribeStudentToCourse', given: [],
    when: { arguments: { courseId: 'c1', studentId: 's1' } },
  };
  addDefinition('scenario-definition', id, 'row-toggle',
    { ...scenario, then: sandbox.deriveThen(model(), scenario) });
  const entry = { key: 'row-toggle', body: model()['scenario-definitions']['row-toggle'] };
  const head = () => sandbox.scenarioRow(model(), entry).children[0];
  const clickOn = (inReveal) => head().onclick({ target: { closest: () => inReveal } });

  check('the whole row toggles a scenario open and shut', () => {
    sandbox.state.openScenarios.clear();
    clickOn(null);
    eq(sandbox.state.openScenarios.has(entry.key), true, 'unfolded by a click beside the name');
    clickOn(null);
    eq(sandbox.state.openScenarios.has(entry.key), false, 'and folded again');
  });

  check('a click among the row\'s actions is not a click on the row', () => {
    clickOn({});
    eq(sandbox.state.openScenarios.has(entry.key), false, 'Edit and the grip leave it folded');
  });
}

// ---------------------------------------------------------------
// The overview a model opens on: read-only, a row per command, the
// stored name and payload kept out of the text and in the tooltip.
// ---------------------------------------------------------------
{
  const { id, model } = build('course-schedules');
  sandbox.setActiveModelId(id);

  const paint = () => {
    const main = sandbox.document.createElement('div');
    sandbox.renderOverview(model(), main);
    return main;
  };

  check('the overview names every command, humanized, and what it reads and appends', () => {
    eq(model().name, 'Course Example (with schedules)', 'the example these expectations are about');
    const text = textOf(paint());
    for (const name of Object.keys(model()['command-definitions'])) {
      eq(text.includes(sandbox.readable(name)), true, 'shows ' + name);
    }
    eq(text.includes('SubscribeStudentToCourse'), false, 'the stored name is not on the page');
    eq(text.includes('Student subscribed to course'), true, 'the event it appends');
    eq(text.includes('others'), true, 'an alias that says more than the group name');
    eq(text.includes('always allowed'), true, 'DefineCourse has no rules');
    eq(text.includes('6 rules'), true, 'SubscribeStudentToCourse has six');
  });

  check('a command row carries its stored name and payload in the tooltip', () => {
    const links = findAll(paint(), (n) => n.className === 'overview-cmd');
    eq(links.length, Object.keys(model()['command-definitions']).length, 'one link per command');
    const define = links.find((n) => (n.attributes.title || '').startsWith('DefineCourse'));
    eq(define.attributes.title, 'DefineCourse\ncapacity: integer\nslots: TimeSlot[]', 'name, then payload');
  });

  check('opening a model lands on the overview; an empty one on the slice page', () => {
    sandbox.switchToModel(id);
    eq(sandbox.state.view, 'overview', 'a model with commands');
    sandbox.render();
    eq(sandbox.state.view, 'overview', 'and stays there once painted');
    const empty = sandbox.createDcbModel('Overview Probe');
    sandbox.switchToModel(empty);
    sandbox.render();
    eq(sandbox.state.view, 'slice', 'nothing to give an overview of');
  });
}

// ---------------------------------------------------------------
// The metro map: a line per command, from the command through the
// projections it reads to the events it appends – and a layout that
// keeps every track horizontal, vertical or at 45°.
// ---------------------------------------------------------------
{
  const slug = (name) => sandbox.PREDEFINED_MODELS.findIndex((m) => m.slug === name);

  check('a line per command: its command, its reads, its appends', () => {
    const map = sandbox.metroCommandMap(build(slug('course-simple')).model());
    const status = map.stations.find((s) => s.name === 'CourseStatus');
    eq(status.lines.length, 5, 'CourseStatus is read by five of six commands');
    const subscribe = map.lines.find((l) => l.command === 'SubscribeStudentToCourse');
    eq(map.stations[subscribe.stations[0]], { name: 'SubscribeStudentToCourse', kind: 'command', lines: [4] },
      'the line starts at its command, a station of its own');
    eq(map.stations[subscribe.stations[subscribe.stations.length - 1]].name, 'StudentSubscribedToCourse', 'the terminus');
    const groups = build(GROUPED).model();
    eq(sandbox.metroReadProjections(groups, groups['command-definitions'].ArchiveCourse), ['Course.status'],
      'a read through a group\'s alias is a read of its projection, by its qualified name');
  });

  const octilinear = (name, layout) => {
    for (const { line, paths } of layout.lines) {
      for (const points of paths) {
        for (let i = 1; i < points.length; i += 1) {
          const dx = Math.abs(points[i][0] - points[i - 1][0]);
          const dy = Math.abs(points[i][1] - points[i - 1][1]);
          eq(dx < 1e-6 || dy < 1e-6 || Math.abs(dx - dy) < 1e-6, true, `${name}: line ${line} runs flat, upright or at 45° (${dx}, ${dy})`);
        }
      }
    }
    for (let i = 0; i < layout.stations.length; i += 1) {
      for (let j = i + 1; j < layout.stations.length; j += 1) {
        const a = layout.stations[i];
        const b = layout.stations[j];
        eq(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) >= 2 * 64 - 1e-6, true,
          `${name}: stations ${i} and ${j} two grid nodes (METRO.GRID, 64px) apart`);
      }
    }
  };

  check('the layout is octilinear, the same every time, and lays no station on another', () => {
    for (const [index, { slug: name }] of sandbox.PREDEFINED_MODELS.entries()) {
      const map = sandbox.metroCommandMap(build(index).model());
      const input = { lines: map.lines, stations: map.stations.map((s) => ({ label: s.name, lines: s.lines, plate: s.kind === 'command' })) };
      const layout = sandbox.metroLayout(input);
      eq(JSON.stringify(sandbox.metroLayout(input)), JSON.stringify(layout), `${name}: the same every time`);
      octilinear(name, layout);
      for (const station of layout.stations) {
        eq(station.stops.length, input.stations[station.station].lines.filter((li) => map.lines[li].stations.length > 1).length,
          `${name}: a stop for each line through station ${station.station}`);
      }
    }
  });

  check('a model of a hundred stations lays out in good time', () => {
    // The shape of a large model's command map: sixty lines, each through
    // a few of a hundred and twenty stations, a handful of them hubs.
    const stations = Array.from({ length: 120 }, (_, i) => ({ label: 'Station number ' + i, lines: [] }));
    const lines = Array.from({ length: 60 }, (_, li) => {
      const visits = [...new Set([li % 7, 7 + ((li * 13) % 50), 57 + ((li * 7) % 40), 97 + (li % 23)])].sort((a, b) => a - b);
      visits.forEach((si) => stations[si].lines.push(li));
      return { stations: visits };
    });
    const started = Date.now();
    const layout = sandbox.metroLayout({ lines, stations });
    eq(Date.now() - started < 4000, true, `took ${Date.now() - started}ms`);
    octilinear('synthetic', layout);
  });

  check('the page paints, and a click traces a command or what meets at a station', () => {
    const { id, model: m } = build(slug('course-tenant'));
    sandbox.setActiveModelId(id);
    const paint = (sel) => {
      sandbox.state.metroSel = sel;
      const main = sandbox.document.createElement('div');
      sandbox.renderMetro(m(), main);
      return textOf(main);
    };
    const idle = paint(null);
    eq(idle.includes('Fit'), true, 'the map zooms');
    eq(idle.includes('Trace'), false, 'no list of commands to pick from: the map is the picker');
    eq(paint({ command: 'DefineCourse' }).includes('Shares reads with'), true, 'a traced command');
    eq(paint({ station: 'command:DefineCourse' }).includes('Shares reads with'), true, 'a command station traces its line');
    eq(paint({ station: 'projection:CourseStatus' }).includes('Shared by'), true, 'a shared read');
    eq(paint({ station: 'event:CourseDefined' }).includes('Feeds back into'), true, 'a terminus');
    eq(paint({ command: 'Gone' }).includes('Click a command'), true, 'a stale selection reads as none');
    for (const [index] of sandbox.PREDEFINED_MODELS.entries()) {
      const { model: each } = build(index);
      sandbox.state.metroSel = null;
      sandbox.renderMetro(each(), sandbox.document.createElement('div'));
    }
    sandbox.state.metroSel = null;
  });
}

// ---------------------------------------------------------------
// The event model: an order by feature and as written, event lanes
// by tag, and a read model wherever an event first moves some state.
// ---------------------------------------------------------------
{
  const { model } = build('course-schedules');
  const em = () => sandbox.eventModel(model());
  const commandsOf = (columns) => columns.filter((c) => c.kind === 'command').map((c) => c.command);

  check('commands are ordered by feature, and within one as they were written', () => {
    eq(model().name, 'Course Example (with schedules)', 'the example these expectations are about');
    eq(commandsOf(em().columns), [
      'DefineCourse', 'ChangeCourseCapacity', 'ArchiveCourse', 'RescheduleCourse',
      'RegisterStudent',
      'SubscribeStudentToCourse', 'UnsubscribeStudentFromCourse',
    ], 'the creating command first, as the author wrote it – not the rail\'s alphabet');
  });

  check('event lanes are tags, and an event with two tags spans both', () => {
    const { lanes, columns } = em();
    eq(lanes, ['CourseId', 'StudentId'], 'in the order the timeline first meets them');
    const subscribe = columns.find((c) => c.command === 'SubscribeStudentToCourse');
    eq(subscribe.events[0].lanes, [0, 1], 'one card across both lanes');
  });

  check('a read model follows the first event that moves each piece of state, once', () => {
    const reads = em().columns.filter((c) => c.kind === 'read');
    eq(reads[0], { kind: 'read', group: 'Course', properties: ['status', 'capacity', 'slots'], from: 'CourseDefined' },
      'what defining a course sets');
    eq(reads.some((r) => r.projection === 'CourseNumbering'), true, 'a standalone projection is a read model too');
    const seen = reads.flatMap((r) => r.properties.map((p) => r.group + '.' + p));
    eq(seen.length, new Set(seen).size, 'no property introduced twice');
    const fromSubscribe = reads.filter((r) => r.from === 'StudentSubscribedToCourse').map((r) => r.group);
    eq(fromSubscribe, ['Course', 'Student'], 'in lane order');
  });

  check('the layout places no two cards on top of each other', () => {
    for (const index of [0, 3, 6]) {
      const { model: m } = build(index);
      const layout = sandbox.eventModelLayout(m(), sandbox.eventModel(m()));
      const cards = layout.cards;
      for (let i = 0; i < cards.length; i += 1) {
        for (let j = i + 1; j < cards.length; j += 1) {
          const a = cards[i];
          const b = cards[j];
          const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
          eq(overlap, false, `${m().name}: ${a.kind} and ${b.kind} at x ${a.x} / ${b.x}`);
        }
      }
    }
  });

  check('the code view paints, and going back to the pages applies what was typed', () => {
    const { id, model: m } = build(GROUPED);
    sandbox.setActiveModelId(id);
    const { state } = sandbox;
    Object.assign(state, { view: 'slice', slice: 'ArchiveCourse', code: false });
    sandbox.enterCode();
    eq(state.code, true, 'in the code');
    const main = sandbox.document.createElement('div');
    sandbox.renderCode(m(), main);
    const text = textOf(main);
    eq(text.includes('In step with the model'), true, 'a clean text says so');
    eq(findAll(main, (n) => n.tag === 'textarea').length, 1, 'the textarea, with no Monaco to load');
    const codeView = sandbox.codeView;
    sandbox.onCodeInput(swap(codeView.text, 'emit CourseArchived { courseId }', 'emit CourseCapacityChanged { courseId }'));
    eq(sandbox.codeDirty(), true, 'edited');
    sandbox.leaveCode();
    eq(state.code, false, 'back on the pages');
    eq(lists(m()['command-definitions'].ArchiveCourse).publishes[0].name, 'CourseCapacityChanged', 'applied on the way');
    eq(sandbox.codeDirty(), false, 'and the text is what the model says');
  });

  check('the code stays the surface across pages it cannot show, and a kind page lands on its section', () => {
    const { id, model: m } = build(GROUPED);
    sandbox.setActiveModelId(id);
    const { state, codeView } = sandbox;
    Object.assign(state, { view: 'slice', slice: 'ArchiveCourse', code: true, openEvent: null });
    eq(sandbox.codeShown(), true, 'a command page is code');
    state.view = 'sandbox';
    eq([state.code, sandbox.codeShown()], [true, false], 'the sandbox is a page, the surface still Code');
    state.view = 'projections';
    eq(sandbox.codeShown(), true, 'and the next definition page is code again');
    eq(sandbox.pageDefinition(), ['projection-definition', null], 'the whole kind');
    sandbox.syncCodeView(m());
    const parsed = sandbox.parseModelSource(codeView.text);
    const lines = codeView.text.split('\n');
    for (const [kind, heading] of [['custom-type-definition', '// Types'], ['event-definition', '// Events']]) {
      const start = sandbox.sourceKindStart(parsed, kind, codeView.text);
      eq(lines[start.line - 1], heading, kind + ' starts at its section comment');
    }
    eq(sandbox.sourceKindStart(parsed, 'no-such-kind', codeView.text), null, 'nothing to land on');
    state.code = false;
  });

  check('the switch rides the header of the code, and unapplied code leads back to where it was left', () => {
    const { id, model: m } = build(GROUPED);
    sandbox.setActiveModelId(id);
    const { state, codeView } = sandbox;
    Object.assign(state, { view: 'slice', slice: 'ArchiveCourse', code: true });
    const main = sandbox.document.createElement('div');
    sandbox.renderCode(m(), main);
    const header = findAll(main, (n) => n.tag === 'header')[0];
    eq(findAll(header, (n) => n.className === 'surface').length, 1, 'the switch, in the header');
    eq(textOf(header).includes('Command') && textOf(header).includes('Archive'), true, 'which definition the code is at');
    eq(sandbox.unappliedCodeButton(m()), null, 'a clean text leaves the bar alone');
    sandbox.onCodeInput(codeView.text + '\n');
    eq(sandbox.unappliedCodeButton(m()), null, 'and so does an edited one on screen');
    state.view = 'sandbox';
    eq(!!sandbox.unappliedCodeButton(m()), true, 'off screen, it is in the bar');
    codeView.last = { modelId: id, kind: 'command-definition', name: 'ArchiveCourse' };
    Object.assign(state, { code: false, slice: null });
    sandbox.resumeCode();
    eq([state.code, state.view, state.slice], [true, 'slice', 'ArchiveCourse'], 'where the code was left');
    codeView.last = { modelId: id, kind: 'event-definition', name: 'NoSuchEvent' };
    state.view = 'overview';
    sandbox.resumeCode();
    eq(state.view, 'slice', 'a definition gone since: where the commands start');
    state.view = 'projections';
    sandbox.resumeCode();
    eq(state.view, 'projections', 'already on a page the code follows: it stays');
    sandbox.revertCode();
    state.code = false;
  });

  check('the split shows the page and its code, only where it fits, and follows the cursor', () => {
    const { id, model: m } = build(GROUPED);
    sandbox.setActiveModelId(id);
    const { state, codeView } = sandbox;
    const narrow = sandbox.matchMedia;
    const cursorLine = sandbox.codeCursorLine;
    try {
      Object.assign(state, { view: 'slice', slice: 'ArchiveCourse', code: false, split: false });
      sandbox.enterSplit();
      eq([state.code, state.split, sandbox.splitShown()], [true, true, false], 'too narrow: the choice is kept, the pages shown');
      sandbox.matchMedia = () => ({ matches: true, addEventListener() {} });
      eq([sandbox.codeShown(), sandbox.splitShown()], [true, true], 'wide enough: both');
      state.view = 'sandbox';
      eq(sandbox.splitShown(), false, 'a page without code is a page');
      state.view = 'slice';

      const main = sandbox.document.createElement('div');
      sandbox.renderSplit(m(), main);
      const header = main.children[0];
      eq(header.tag, 'header', 'the page\'s header leads, over both');
      eq(findAll(header, (n) => n.className === 'surface')[0].children.length, 3, 'Visual, Split, Code');
      const columns = findAll(main, (n) => n.className === 'split')[0].children;
      eq(columns.map((c) => c.className), ['split-page', 'split-code'], 'the page, then the code');
      eq(findAll(columns[1], (n) => n.tag === 'header').length, 0, 'the code brings no header of its own');
      eq(findAll(columns[1], (n) => n.tag === 'textarea').length, 1, 'but its text');

      sandbox.syncCodeView(m());
      const lines = codeView.text.split('\n');
      const lineOf = (start) => lines.findIndex((l) => l.startsWith(start)) + 1;
      sandbox.codeCursorLine = () => lineOf('command ArchiveCourse');
      eq(sandbox.followCodeCursor(), false, 'the page already shows it');
      sandbox.codeCursorLine = () => lineOf('command DefineCourse');
      eq(sandbox.followCodeCursor(), true, 'another command: the page follows');
      eq([state.view, state.slice], ['slice', 'DefineCourse'], 'to it');
      eq(codeView.following, false, 'and the code took the move as the cursor\'s, not the page\'s');
      state.view = 'events';
      state.openEvent = null;
      sandbox.codeCursorLine = () => lineOf('event ');
      eq(sandbox.followCodeCursor(), false, 'the whole kind\'s page covers each of its kind');

      state.view = 'slice';
      sandbox.enterCode();
      eq([state.code, state.split], [true, false], 'Code from the split: the text alone');
      sandbox.codeCursorLine = () => lineOf('command ArchiveCourse');
      sandbox.enterSplit();
      eq([state.split, state.slice], [true, 'ArchiveCourse'], 'and back, the page at the cursor');
    } finally {
      sandbox.matchMedia = narrow;
      sandbox.codeCursorLine = cursorLine;
      Object.assign(state, { code: false, split: false });
    }
  });

  check('the fold modes: nothing, the scenarios groups, then every definition around them', () => {
    const text = [
      'event A { x: integer }',
      'command Do(x: integer) {',
      '  emit A { x }',
      '  scenarios {',
      '    scenario "one" {',
      '      when Do { x: 1 }',
      '    }',
      '  }',
      '}',
      'projection P: integer = 0 {',
      '  on A => increment 1',
      '}',
    ].join('\n');
    eq(sandbox.codeFoldLines(text, 'open', []), [], 'nothing');
    eq(sandbox.codeFoldLines(text, 'scenarios', []), [4], 'the group');
    eq(sandbox.codeFoldLines(text, 'all', []), [4, 2, 10], 'the group first, then each definition');
    eq(sandbox.codeFoldLines(text, 'all', [6]), [10], 'a fault keeps its group and its definition open');
  });

  check('a text the model moved under stays stale through a model switch, and is never applied', () => {
    const { id, model: m } = build(GROUPED);
    const other = createDcbModel('Other');
    const { state, codeView } = sandbox;
    sandbox.setActiveModelId(id);
    Object.assign(state, { view: 'slice', slice: 'ArchiveCourse', code: true });
    const paint = () => sandbox.renderCode(sandbox.activeModel(), sandbox.document.createElement('div'));
    paint();
    sandbox.onCodeInput(swap(codeView.text, 'student.subscriptionCount < 10', 'student.subscriptionCount < 12'));
    const body = lists(m()['command-definitions'].ArchiveCourse);
    body.publishes[0].name = 'CourseCapacityChanged';
    updateDefinition('command-definition', id, 'ArchiveCourse', body);
    paint();
    eq(codeView.stale, true, 'stale on its own model');
    sandbox.setActiveModelId(other);
    paint();
    eq(sandbox.codeDirty(), false, 'the other model has its own text');
    sandbox.setActiveModelId(id);
    paint();
    eq([codeView.stale, sandbox.codeDirty()], [true, true], 'still stale, still edited, when it comes back');
    sandbox.leaveCode();
    eq(lists(m()['command-definitions'].ArchiveCourse).publishes[0].name, 'CourseCapacityChanged', 'the change it missed survives');
  });

  check('the page paints, rule counts and all', () => {
    const { id, model: m } = build('content-decisions-boundary');
    sandbox.setActiveModelId(id);
    const main = sandbox.document.createElement('div');
    sandbox.renderEventModel(m(), main);
    const text = textOf(main);
    eq(text.includes('Events tagged'), true, 'a tag lane');
    eq(text.includes('2 rules'), true, 'UpdateText counts its rules');
  });
}

// The help explains the playground and leaves the notation to the
// reference on dcb.events; beside it, where to send feedback and
// issues – each in a new tab, and nothing else. The FAQ links what its
// answers mention.
check('the help modal links the notation reference, feedback and issues, and nothing else', () => {
  sandbox.state.helpPage = 'start';
  const links = findAll(sandbox.helpModal(), (n) => n.tag === 'a');
  eq(links.map((a) => [a.attributes.href, a.attributes.target]), [
    [sandbox.NOTATION_REFERENCE_URL, '_blank'], [sandbox.FEEDBACK_URL, '_blank'], [sandbox.ISSUES_URL, '_blank']]);
});

// Shortcuts read the way the keyboard in front of the reader labels
// them: glyphs in Apple's order on a Mac, Ctrl and words elsewhere.
check('a shortcut is spelled for the platform it is read on', () => {
  const platform = sandbox.navigator.platform;
  try {
    sandbox.navigator.platform = 'MacIntel';
    eq(['Mod+K', 'Mod+Shift+Z', 'Ctrl+Space', 'Mod+Enter', 'Mod+click', 'Shift+F12', 'Esc'].map(sandbox.shortcutText),
      ['⌘K', '⇧⌘Z', '⌃Space', '⌘↩', '⌘-click', '⇧F12', 'Esc'], 'a Mac');
    sandbox.navigator.platform = 'Win32';
    eq(['Mod+K', 'Mod+Shift+Z', 'Ctrl+Space', 'Mod+Enter', 'Mod+click', 'Shift+F12', 'Esc'].map(sandbox.shortcutText),
      ['Ctrl+K', 'Ctrl+Shift+Z', 'Ctrl+Space', 'Ctrl+Enter', 'Ctrl+click', 'Shift+F12', 'Esc'], 'anything else');
    sandbox.navigator.platform = 'Linux x86_64';
    eq(sandbox.shortcutText('Mod+S'), 'Ctrl+S', 'Linux is anything else');
    sandbox.navigator.userAgentData = { platform: 'macOS' };
    eq(sandbox.shortcutText('Mod+S'), '⌘S', 'the client hint wins over the legacy platform');
  } finally {
    sandbox.navigator.platform = platform;
    delete sandbox.navigator.userAgentData;
  }
});

// The help is a sidebar of pages: it opens on Getting started, the FAQ
// has a page of its own, and the shortcuts are kept apart on theirs.
check('the help modal opens on Getting started, beside the FAQ and the shortcuts', () => {
  sandbox.state.helpPage = 'start';
  const modal = sandbox.helpModal();
  const nav = findAll(modal, (n) => n.tag === 'button' && /help-nav-item/.test(n.className)).map(textOf);
  eq(nav, ['Getting started', 'FAQ', '⌨ Keyboard shortcuts'], 'the sidebar');
  eq(textOf(modal).includes(sandbox.HELP_CLAIM), true, 'the claim');
  eq(findAll(modal, (n) => n.tag === 'kbd').length, 0, 'no shortcuts on it');
  const button = (label) => findAll(modal, (n) => n.tag === 'button' && textOf(n) === label)[0];
  eq(!!button('Close'), true, 'closed with Close');
  button('FAQ').onclick();
  eq(sandbox.state.helpPage, 'faq', 'the FAQ is a page');
  sandbox.state.helpPage = 'start';
});

check('the FAQ answers in text, links in a new tab and shortcuts as kbd', () => {
  sandbox.state.helpPage = 'faq';
  const modal = sandbox.helpModal();
  eq(findAll(modal, (n) => n.tag === 'h4').length, sandbox.HELP_FAQ.length, 'a heading per question');
  const links = findAll(modal, (n) => n.tag === 'a' && n.attributes.target === '_blank');
  eq(links.some((a) => a.attributes.href === sandbox.ISSUES_URL && textOf(a) === 'report it on GitHub ↗'), true, 'a link in an answer');
  eq(links.some((a) => a.attributes.href.endsWith('/skills/dcb-notation') && textOf(a) === 'dcb-notation skill ↗'), true, 'the skill');
  eq(findAll(modal, (n) => n.tag === 'kbd').length, 2, 'the share and undo shortcuts');
  sandbox.state.helpPage = 'start';
});

// The demo video loads nothing until it is played, and then only the
// cookieless player.
check('the help video is a play button until pressed, then the youtube-nocookie player', () => {
  sandbox.state.helpPage = 'start';
  sandbox.state.helpVideoPlaying = false;
  eq(findAll(sandbox.helpModal(), (n) => n.tag === 'iframe').length, 0, 'nothing loaded up front');
  const play = findAll(sandbox.helpModal(), (n) => n.tag === 'button' && /help-video/.test(n.className));
  eq(play.length, 1, 'a play button');
  play[0].onclick();
  const frames = findAll(sandbox.helpModal(), (n) => n.tag === 'iframe');
  eq(frames.length, 1, 'the player, once played');
  eq(frames[0].attributes.src.startsWith('https://www.youtube-nocookie.com/embed/'), true, 'cookieless');
  sandbox.state.helpVideoPlaying = false;
});

check('the help modal lists the keyboard shortcuts, as kbd, on a page of their own', () => {
  const platform = sandbox.navigator.platform;
  try {
    sandbox.navigator.platform = 'Win32';
    sandbox.state.helpPage = 'keys';
    const modal = sandbox.helpModal();
    const text = textOf(modal);
    eq(text.includes('Keyboard shortcuts'), true, 'a page of its own');
    eq(text.includes('⌘'), false, 'no Mac glyph off a Mac');
    const keys = findAll(modal, (n) => n.tag === 'kbd').map(textOf);
    for (const key of ['Ctrl+K', 'Ctrl+S', 'Ctrl+Z', 'Ctrl+Shift+Z', '?', 'Esc', 'Ctrl+Enter', 'F2']) {
      eq(keys.includes(key), true, key);
    }
  } finally {
    sandbox.navigator.platform = platform;
    sandbox.state.helpPage = 'start';
  }
});

// The anchors an `ⓘ` links are a contract with dcb.events, whose build
// checks every one of them exists.
check('the reference links only anchors the website defines', () => {
  eq(sandbox.notationReference('no-such-anchor'), sandbox.NOTATION_GUIDE_URL, 'an anchor it does not know is the guide');
  const links = sandbox.helpReferenceLinks();
  eq(links[0], sandbox.NOTATION_GUIDE_URL, 'the guide');
  eq(links.every((link) => link.startsWith(sandbox.NOTATION_GUIDE_URL)), true, 'only the notation pages');
  eq(links.length, 25, 'the anchors the website defines, and no new one before it does');
  // dcb.events reads the list by loading shared.js with nothing around
  // it – no window, no document – so loading it must need neither.
  const bare = require('vm').createContext({});
  require('vm').runInContext(require('fs').readFileSync(require('path').join(__dirname, 'shared.js'), 'utf8')
    + '\n;globalThis.links = helpReferenceLinks();', bare);
  eq(bare.links, links, 'and the same list, read without a browser');
});

// ---------------------------------------------------------------
// The experimental flag gates authoring, never reading: what a model
// uses is named, and named on the page when the flag is off.
// ---------------------------------------------------------------
{
  check('experimentalFeatures names what a model uses', () => {
    const { model } = build(GROUPED);
    eq(sandbox.experimentalFeatures(model()), [], 'groups are not experimental, nor are feature groups');
    const derived = build('content-decisions-derived').model;
    eq(sandbox.experimentalFeatures(derived()), [], 'a derived projection is not experimental');
  });

  check('a shipped model is marked experimental exactly when it uses something experimental', () => {
    sandbox.PREDEFINED_MODELS.forEach((entry, index) => {
      const { model } = build(index);
      const used = sandbox.experimentalFeatures(model()).map((f) => f.feature);
      eq(!!entry.experimental, used.length > 0, `${entry.slug}: ${[...new Set(used)].join(', ') || 'nothing experimental'}`);
    });
  });

  check('a model of types, events, projections and commands uses none', () => {
    store.clear();
    sandbox.bumpLogRevision();
    const id = sandbox.createDcbModel('Core Probe');
    sandbox.applyModelSource(id, [
      'model "Core Probe"',
      'tag type DocumentId = string',
      'event Labelled { tag documentId: DocumentId, label: string }',
      'projection Label (tag documentId: DocumentId): string = "" {',
      '  on Labelled => set event.data.label',
      '}',
      'command Relabel(documentId: DocumentId, label: string) {',
      '  alias current = Label(documentId)',
      '  require current != label',
      '    else reject "Label is unchanged"',
      '  emit Labelled { documentId, label }',
      '}',
    ].join('\n'));
    const model = projectState()[id];
    eq(sandbox.experimentalFeatures(model), [], 'nothing experimental');
    eq(sandbox.experimentalNotice(model), null, 'so nothing to say, flag or not');
  });

  check('icons are not experimental, and an unmarked command or event shows its kind\'s mark', () => {
    store.clear();
    sandbox.bumpLogRevision();
    const id = sandbox.createDcbModel('Icon Probe');
    sandbox.applyModelSource(id, [
      'model "Icon Probe"',
      'tag type DocumentId = string',
      '@icon("📄")',
      'event Opened { tag documentId: DocumentId }',
      'event Closed { tag documentId: DocumentId }',
      'event Archived { tag documentId: DocumentId }',
      '@icon("🗑️")',
      'command Close(documentId: DocumentId) {',
      '  emit Closed { documentId }',
      '}',
      'command Archive(documentId: DocumentId) {',
      '  emit Archived { documentId }',
      '}',
    ].join('\n'));
    const model = projectState()[id];
    eq(sandbox.experimentalFeatures(model), [], 'an @icon is nothing experimental');
    eq(sandbox.commandIcon(model, 'Close'), '🗑️', 'an authored command mark');
    eq(sandbox.commandIcon(model, 'Archive'), '➜', 'an unmarked command: the command mark');
    eq(sandbox.eventIcon(model, 'Opened'), '📄', 'an authored event mark');
    eq(sandbox.eventIcon(model, 'Closed'), '🗑️', 'an unmarked event borrows its one command\'s authored mark');
    eq(sandbox.eventIcon(model, 'Archived'), '↯', 'but never its fallback');
    eq(sandbox.modelToSource(model).includes('↯'), false, 'a fallback is never written');
  });

  check('no language construct is experimental, so the notice has nothing to say', () => {
    store.set('dcb-playground:experimental', 'off');
    sandbox.PREDEFINED_MODELS.forEach((entry, index) => {
      eq(sandbox.experimentalNotice(build(index).model()), null, entry.slug);
    });
    eq(sandbox.experimentalNotice(build(GROUPED).model()), null, 'nor a model with groups');
    store.set('dcb-playground:experimental', 'on');
  });

  check('a share link turns it on for the session, a setting clears that', () => {
    store.set('dcb-playground:experimental', 'off');
    sandbox.enableExperimentalForSession();
    eq(sandbox.experimental(), true, 'on for this session');
    eq(store.get('dcb-playground:experimental'), 'off', 'without touching the stored choice');
    sandbox.setExperimental(false);
    eq(sandbox.experimental(), false, 'turning it off in Settings wins');
    sandbox.setExperimental(true);
    eq(store.get('dcb-playground:experimental'), 'on', 'and turning it on is stored');
  });
}

// ---------------------------------------------------------------
// Naming a new command is a page of its own in the main area, whatever
// began it. On a phone the rail is a closed drawer, and a form painted
// into it was a button that did nothing. Here the page's elements are
// kept per id for one render, so a test can ask which of them the form
// landed in.
// ---------------------------------------------------------------
{
  const screen = {};
  const realGetElementById = sandbox.document.getElementById;
  sandbox.document.getElementById = (id) => (screen[id] ||= sandbox.document.createElement('div'));
  const fresh = () => { for (const key of Object.keys(screen)) delete screen[key]; };
  const repaint = () => { fresh(); sandbox.render(); };
  const naming = (node) => textOf(node).includes('New command');
  const button = (node, label) => findAll(node, (n) => n.tag === 'button' && textOf(n) === label)[0];

  check('the empty model\'s first command is named on the page, not in the rail', () => {
    store.clear();
    sandbox.bumpLogRevision();
    const id = sandbox.createDcbModel('Empty Probe');
    sandbox.setActiveModelId(id);
    sandbox.closeForms();
    Object.assign(sandbox.state, { view: 'slice', slice: null, code: false, railOpen: false });
    repaint();
    const first = button(screen.main, '+ First command');
    eq(!!first, true, 'the blank page offers it');
    fresh();
    first.onclick();
    eq(naming(screen.main), true, 'the form is in the main area');
    eq(naming(screen.rail), false, 'and not in the drawer a phone keeps closed');
    sandbox.closeForms();
  });

  const { id, model } = build(GROUPED);
  sandbox.setActiveModelId(id);
  const feature = sandbox.featureGroups(model()).find((g) => g.name !== sandbox.UNGROUPED).name;

  check('the rail\'s "+ Command" opens the page and closes the drawer', () => {
    sandbox.closeForms();
    Object.assign(sandbox.state, { view: 'slice', slice: 'DefineCourse', code: false, railOpen: true });
    repaint();
    const add = button(screen.rail, '+ Command');
    fresh();
    add.onclick();
    eq(naming(screen.main), true, 'the form is in the main area');
    eq(naming(screen.rail), false, 'and not in the rail');
    eq(sandbox.state.railOpen, false, 'the drawer steps aside for it');
    sandbox.closeForms();
  });

  check('a feature heading\'s "+" says on the page where the command lands', () => {
    sandbox.closeForms();
    Object.assign(sandbox.state, { view: 'slice', slice: 'DefineCourse', code: false, railOpen: true });
    repaint();
    const plus = findAll(screen.rail, (n) => n.tag === 'button'
      && n.attributes.title === 'Add a command to this feature')[0];
    eq(!!plus, true, 'the heading offers it');
    fresh();
    sandbox.beginNewCommand(model(), feature);
    eq(naming(screen.main), true, 'the form is in the main area');
    eq(textOf(screen.main).includes('in ' + feature), true, `got: ${textOf(screen.main)}`);
    eq(naming(screen.rail), false, 'and not under the heading');

    const input = findAll(screen.main, (n) => n.tag === 'input')[0];
    input.oninput({ target: { value: 'audit course' } });
    button(screen.main, 'Add').onclick();
    eq(sandbox.featureOf(model()['command-definitions'].AuditCourse), feature, 'and it lands there');
    eq(sandbox.state.slice, 'AuditCourse', 'its page opens');
  });

  check('cancelling goes back to the page that was open', () => {
    sandbox.closeForms();
    Object.assign(sandbox.state, { view: 'slice', slice: 'DefineCourse', code: false, railOpen: false });
    repaint();
    const before = textOf(screen.main);
    fresh();
    sandbox.beginNewCommand(model());
    eq(naming(screen.main), true, 'the form replaces the page');
    const cancel = button(screen.main, 'Cancel');
    fresh();
    cancel.onclick();
    eq(naming(screen.main), false, 'the form is gone');
    eq(textOf(screen.main), before, 'and the command page is back as it was');
  });

  sandbox.document.getElementById = realGetElementById;
}

// ---------------------------------------------------------------
// Definition modals: a custom type or a projection created and edited
// from the command that needs it, without leaving the command – and
// without losing the rule or input that was half-built when the need
// came up.
// ---------------------------------------------------------------
{
  const screen = {};
  const realGetElementById = sandbox.document.getElementById;
  sandbox.document.getElementById = (id) => (screen[id] ||= sandbox.document.createElement('div'));
  const fresh = () => { for (const key of Object.keys(screen)) delete screen[key]; };
  const repaint = () => { fresh(); sandbox.render(); };
  const modal = () => screen['modal-host'];
  const button = (node, label) => findAll(node, (n) => n.tag === 'button' && textOf(n) === label)[0];
  const offering = (node, label) => findAll(node, (n) => n.tag === 'select'
    && findAll(n, (o) => o.tag === 'option' && textOf(o) === label).length)[0];
  const press = (node, label) => {
    const b = button(node, label);
    if (!b) throw new Error(`no "${label}" button on screen`);
    fresh();
    b.onclick();
  };
  const choose = (select, value) => { fresh(); select.onchange({ target: { value } }); };
  const NEW = ' new definition';

  // A shipped model, with the flag off – the page most people see.
  const { id, model } = build('course-simple');
  sandbox.setActiveModelId(id);
  store.set('dcb-playground:experimental', 'off');
  const openRuleAdder = () => {
    sandbox.state.defFrames = [];
    sandbox.closeForms();
    Object.assign(sandbox.state, { view: 'slice', slice: 'DefineCourse', code: false, tab: 'definition',
      wizard: null, adder: 'rule' });
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '' };
    repaint();
  };

  check('a rule\'s first question offers a new projection, flag or no flag', () => {
    openRuleAdder();
    eq(!!offering(screen.main, '+ New projection…'), true, 'among what the rule can be about');
  });

  check('a projection made from that row is the rule\'s answer, and the rule is still there', () => {
    openRuleAdder();
    const rule = sandbox.state.ruleDraft;
    choose(offering(screen.main, '+ New projection…'), NEW);
    eq(sandbox.state.defFrames.length, 1, 'a modal is up');
    eq(sandbox.state.ruleDraft, null, 'the rule is set aside, out of reach of the modal\'s own forms');
    eq(/New projection/.test(textOf(modal())), true, 'asking for a new projection');
    eq(/What is this rule about\?/.test(textOf(screen.main)), true, 'the half-built rule still shows behind it');

    findAll(modal(), (n) => n.tag === 'input')[0].oninput({ target: { value: 'Course seats' } });
    press(modal(), 'Create');
    eq(!!model()['projection-definitions'].CourseSeats, true, 'it is created');
    eq(model()['projection-definitions'].CourseSeats.tags, [{ name: 'courseId', tagType: 'CourseId' }],
      'partitioned by what its name starts with');
    eq(sandbox.state.projWizard && sandbox.state.projWizard.at, 'kind', 'and revealed from its first step');
    eq(sandbox.state.defFrames.length, 1, 'and the modal stays, on the projection it made');
    eq(/autosaved/.test(textOf(modal())), true, 'now its editor');
    eq(sandbox.state.projDraft && sandbox.state.projDraft.name, 'CourseSeats', 'editing through its draft');

    press(modal(), 'Close');
    eq(sandbox.state.defFrames.length, 0, 'Close closes it');
    eq(sandbox.state.ruleDraft, rule, 'the very rule that asked is back');
    eq(rule.target, 'projection:CourseSeats', 'with the new projection as its answer');
    eq(sandbox.state.adder, 'rule', 'and its adder still open');
    eq(sandbox.state.projDraft, null, 'the modal\'s draft does not stay behind');
  });

  check('a name that says no partition takes the one the command is about', () => {
    openRuleAdder();
    choose(offering(screen.main, '+ New projection…'), NEW);
    findAll(modal(), (n) => n.tag === 'input')[0].oninput({ target: { value: 'Seats offered' } });
    press(modal(), 'Create');
    eq(model()['projection-definitions'].SeatsOffered.tags, [{ name: 'courseId', tagType: 'CourseId' }],
      'DefineCourse takes one course id');
    press(modal(), 'Close');
  });

  check('closing before Create leaves the rule exactly as it was', () => {
    openRuleAdder();
    const before = JSON.stringify(sandbox.state.ruleDraft);
    choose(offering(screen.main, '+ New projection…'), NEW);
    press(modal(), '×');
    eq(JSON.stringify(sandbox.state.ruleDraft), before, 'nothing chosen');
  });

  check('an input\'s new type is created in a modal and lands on the half-typed input', () => {
    sandbox.state.defFrames = [];
    sandbox.closeForms();
    Object.assign(sandbox.state, { view: 'slice', slice: 'DefineCourse', adder: 'in' });
    repaint();
    const field = sandbox.state.fieldDraft;
    field.name = 'seat';
    choose(offering(screen.main, '+ New custom type…'), NEW);
    eq(sandbox.state.defFrames.length, 1, 'a modal is up');
    // The editors inside open and close their forms like anywhere else;
    // none of it reaches the field set aside underneath.
    sandbox.closeForms();
    press(modal(), '+ New record');
    const name = findAll(modal(), (n) => n.tag === 'input')[0];
    name.oninput({ target: { value: 'Seat' } });
    press(modal(), 'Add');
    eq(!!model()['custom-type-definitions'].Seat, true, 'the type is created');
    eq(/value/.test(textOf(modal())), true, 'and its editor shows, with the field it starts with');
    eq(sandbox.state.fieldDraft, null, 'the input row is still set aside');
    press(modal(), 'Close');
    eq(sandbox.state.fieldDraft, field, 'the half-typed input is back');
    eq(field.propertyType, 'Seat', 'typed with the new type');
    eq(field.name, 'seat', 'its name untouched');
    sandbox.closeForms();
  });

  check('a tag type is one of the forms a new type is offered in, and its value a picked base type', () => {
    sandbox.state.defFrames = [];
    sandbox.closeForms();
    Object.assign(sandbox.state, { view: 'slice', slice: 'DefineCourse' });
    sandbox.openDefinitionModal(model(), { kind: 'custom-type' });
    fresh();
    sandbox.render();
    press(modal(), '+ New tag type');
    findAll(modal(), (n) => n.tag === 'input')[0].oninput({ target: { value: 'Seat id' } });
    press(modal(), 'Add');
    eq(JSON.stringify(model()['custom-type-definitions'].SeatId),
      JSON.stringify({ schema: { type: 'string' }, isTag: true }), 'a single value, tagged from the start');

    const base = findAll(modal(), (n) => n.tag === 'select'
      && findAll(n, (o) => o.tag === 'option' && textOf(o) === 'integer').length)[0];
    eq(!!base, true, 'its type is picked');
    eq(/tags every event carrying it as SeatId:…/.test(textOf(modal())), true, 'and the tag it writes is said');
    eq(!!button(modal(), 'Save'), false, 'the JSON Schema waits behind Advanced');
    eq(findAll(modal(), (n) => n.tag === 'input' && n.attributes.type === 'checkbox').length, 0,
      'no tag checkbox');
    choose(base, 'integer');
    eq(JSON.stringify(model()['custom-type-definitions'].SeatId.schema), '{"type":"integer"}', 'retyped');

    sandbox.updateDefinition('custom-type-definition', model().id, 'SeatId',
      { schema: { type: 'integer', minimum: 1 }, isTag: true });
    fresh();
    sandbox.render();
    eq(/\+ minimum – see Advanced/.test(textOf(modal())), true, 'a schema saying more than its type says so');

    press(modal(), 'Advanced');
    eq(!!button(modal(), 'Save'), true, 'the JSON Schema, behind the switch');
    eq(/tag schema/.test(textOf(modal())), true, 'the tag schema too');
    press(modal(), 'single value');
    eq(model()['custom-type-definitions'].SeatId.isTag, undefined, 'the form is switched there');
    press(modal(), 'tag type');
    eq(model()['custom-type-definitions'].SeatId.isTag, true, 'and back');
    press(modal(), 'Advanced');
    press(modal(), 'Close');
  });

  check('a projection\'s modal may open a type\'s – one level, and the way back is named', () => {
    sandbox.state.defFrames = [];
    sandbox.closeForms();
    Object.assign(sandbox.state, { view: 'slice', slice: 'DefineCourse' });
    sandbox.openDefinitionModal(model(), { kind: 'projection' });
    fresh();
    sandbox.render();
    findAll(modal(), (n) => n.tag === 'input')[0].oninput({ target: { value: 'Seat kind count' } });
    press(modal(), 'Create');
    // Its type is the initial state's, two steps on – whatever the
    // partition step's button says about what its name guessed.
    for (let i = 0; i < 2; i++) {
      const next = findAll(modal(), (n) => n.tag === 'button' && /→$/.test(textOf(n)))[0];
      fresh();
      next.onclick();
    }
    eq(sandbox.state.projWizard.at, 'initial', 'at its initial state');
    choose(offering(modal(), '+ New custom type…'), NEW);
    eq(sandbox.state.defFrames.length, 2, 'stacked once');
    eq(/Back to Seat kind count/.test(textOf(modal())), true, 'saying what is underneath');
    eq(!!offering(modal(), '+ New custom type…'), false, 'and offering nothing deeper');
    sandbox.openDefinitionModal(model(), { kind: 'custom-type' });
    eq(sandbox.state.defFrames.length, 2, 'nor opening it');

    press(modal(), '+ New enum');
    findAll(modal(), (n) => n.tag === 'input')[0].oninput({ target: { value: 'Seat kind' } });
    press(modal(), 'Add');
    eq(sandbox.state.defFrames[0].draft.body.valueType, 'SeatKind', 'the projection now holds it');
    press(modal(), '‹ Back to Seat kind count');
    eq(sandbox.state.defFrames.length, 1, 'back on the projection');
    press(modal(), '×');
    eq(sandbox.state.defFrames.length, 0, 'and closed');
  });

  check('an input\'s custom type opens from its edit mode, without its removal', () => {
    sandbox.state.defFrames = [];
    sandbox.closeForms();
    Object.assign(sandbox.state, { view: 'slice', slice: 'DefineCourse' });
    repaint();
    eq(findAll(screen.main, (n) => n.tag === 'button'
      && n.attributes['aria-label'] === 'Edit Course id').length, 0,
      'no pencil on the row – it read as editing the input');
    eq(!!button(screen.main, 'Edit the type Course id…'), false, 'not before the input is opened');
    sandbox.openMember('payload:DefineCourse', 'courseId');
    repaint();
    const edit = button(screen.main, 'Edit the type Course id…');
    eq(!!edit, true, 'offered in the input\'s edit mode, worded as the type\'s');
    fresh();
    edit.onclick();
    eq(sandbox.state.defFrames.length, 1, 'opens it');
    eq(!!button(modal(), 'Rename'), true, 'renamed here');
    eq(!!button(modal(), 'Remove'), false, 'but never removed from under the command');
    press(modal(), 'Close');
  });

  check('another dialog closes it and gives the page its forms back', () => {
    openRuleAdder();
    const rule = sandbox.state.ruleDraft;
    choose(offering(screen.main, '+ New projection…'), NEW);
    sandbox.state.help = true;
    repaint();
    eq(sandbox.state.defFrames.length, 0, 'the modal stepped aside');
    eq(sandbox.state.ruleDraft, rule, 'the rule is back underneath the help');
    sandbox.state.help = false;
    sandbox.closeForms();
  });

  check('leaving for a definition\'s page closes every modal on the way', () => {
    openRuleAdder();
    sandbox.openDefinitionModal(model(), { kind: 'projection', name: 'CourseStatus' });
    fresh();
    sandbox.render();
    press(modal(), 'Open its page');
    eq(sandbox.state.defFrames.length, 0, 'no modal left');
    eq(sandbox.state.view, 'projections', 'on the projection\'s own page');
    eq(sandbox.state.projDraft && sandbox.state.projDraft.name, 'CourseStatus', 'opened there');
    sandbox.closeForms();
  });

  sandbox.document.getElementById = realGetElementById;
}

// ---------------------------------------------------------------
// The projection editor: sections, the usage beside them, and the
// Advanced switch over what most projections never need.
// ---------------------------------------------------------------
{
  const { id, model } = build('course-simple');
  sandbox.setActiveModelId(id);
  store.set('dcb-playground:experimental', 'off');
  const ADVANCED = 'dcb-playground:projection-advanced';
  const editorOf = (name) => {
    sandbox.closeForms();
    const body = model()['projection-definitions'][name];
    sandbox.state.projDraft = { name, body: projectionDraftFrom(body) };
    const root = sandbox.document.createElement('div');
    for (const node of sandbox.projectionFields(model(), sandbox.state.projDraft.body)) root.appendChild(node);
    return root;
  };
  const optionsOf = (root, label) => {
    const field = findAll(root, (n) => n.tag === 'label' && n.className === 'pfield'
      && textOf(n).startsWith(label))[0];
    const select = field && findAll(field, (n) => n.tag === 'select')[0];
    return select ? findAll(select, (n) => n.tag === 'option').map(textOf) : [];
  };

  check('the initial value is one picker, and null is one of its options', () => {
    store.set(ADVANCED, 'off');
    eq(optionsOf(editorOf('StudentExists'), 'starts at'), ['false', 'true', 'null'], 'a boolean');
    eq(optionsOf(editorOf('CourseStatus'), 'starts at').includes('null'), true, 'an enum');
    eq(optionsOf(editorOf('CourseCapacity'), 'starts at'), ['value…', 'null'], 'a number is typed');
    eq(optionsOf(editorOf('CourseSubscribedStudentIds'), 'starts at'), ['list…', 'null'], 'a list');
    sandbox.closeForms();
  });

  check('picking null stores null, not an empty value', () => {
    const root = editorOf('StudentExists');
    const field = findAll(root, (n) => n.className === 'pfield' && textOf(n).startsWith('starts at'))[0];
    findAll(field, (n) => n.tag === 'select')[0].onchange({ target: { value: ' null' } });
    eq(sandbox.state.projDraft.body.initialValue, null, 'null');
    eq(cleanProjectionBody(sandbox.state.projDraft.body).initialValue, null, 'and saved as null');
    sandbox.closeForms();
  });

  check('the Advanced switch keeps deriving and who reads it out of the way until asked', () => {
    store.set(ADVANCED, 'off');
    const toggle = (root) => findAll(root, (n) => n.tag === 'label' && textOf(n).trim() === 'derived projection').length;
    eq(toggle(editorOf('CourseCapacity')), 0, 'no deriving offered');
    const off = textOf(editorOf('CourseCapacity'));
    eq(/read by/i.test(off), false, 'no readers');
    eq(/query/i.test(off), true, 'the query is always there');
    eq(off.includes('Course defined'), true, 'with the events it handles');
    store.set(ADVANCED, 'on');
    eq(toggle(editorOf('CourseCapacity')), 1, 'deriving is offered');
    const on = textOf(editorOf('CourseCapacity'));
    eq(/read by/i.test(on), true, 'and who reads it is said');
    store.set(ADVANCED, 'off');
    sandbox.closeForms();
  });

  check('a derived projection shows its kind with the switch off', () => {
    store.set(ADVANCED, 'off');
    const { id: derivedId, model: derived } = build(
      sandbox.PREDEFINED_MODELS.findIndex((m) => m.slug === 'content-decisions-derived'));
    sandbox.setActiveModelId(derivedId);
    const name = 'DocumentHasPendingChanges';
    sandbox.state.projDraft = { name, body: projectionDraftFrom(derived()['projection-definitions'][name]) };
    const root = sandbox.document.createElement('div');
    for (const node of sandbox.projectionFields(derived(), sandbox.state.projDraft.body)) root.appendChild(node);
    eq(textOf(root).includes('derived projection'), true, 'the switch hides offers, not what is stored');
    sandbox.setActiveModelId(id);
    sandbox.closeForms();
  });

  check('a computing derived projection edits as one, and stores back unchanged', () => {
    const { id: hoursId, model: hours } = build(sandbox.PREDEFINED_MODELS.findIndex((m) => m.slug === 'developer-hours'));
    sandbox.setActiveModelId(hoursId);
    const stored = hours()['projection-definitions'].DeveloperRemainingHoursForWeek;
    eq(cleanProjectionBody(projectionDraftFrom(stored)), stored, 'through the editor and back');
    sandbox.state.projDraft = { name: 'DeveloperRemainingHoursForWeek', body: projectionDraftFrom(stored) };
    const root = sandbox.document.createElement('div');
    for (const node of sandbox.projectionFields(hours(), sandbox.state.projDraft.body)) root.appendChild(node);
    const groups = findAll(root, (node) => node.label !== undefined).map((node) => node.label);
    eq(groups.includes('compute → number'), true, 'the picker groups computations: ' + groups.join(', '));
    eq(groups.includes('compare → boolean'), true, 'beside comparisons');
    eq(findAll(root, (node) => node.tag === 'label' && textOf(node) === ' not').length, 0,
      'and a computation has nothing to negate');
    const comparing = sandbox.deepClone(stored);
    comparing.derived = { ...comparing.derived, predicate: 'equals' };
    delete comparing.derived.operator;
    const compareRoot = sandbox.document.createElement('div');
    for (const node of sandbox.projectionFields(hours(), projectionDraftFrom(comparing))) compareRoot.appendChild(node);
    eq(findAll(compareRoot, (node) => node.tag === 'label' && textOf(node) === ' not').length, 1, 'where a comparison has');
    sandbox.setActiveModelId(id);
    sandbox.closeForms();
  });

  // A row's `tag` toggle, as `{checked, disabled}`, in row order.
  const tagToggles = (root) => findAll(root, (node) => node.tag === 'label' && textOf(node) === ' tag')
    .map((label) => findAll(label, (node) => node.tag === 'input')[0].attributes)
    .map((attributes) => ({ checked: 'checked' in attributes, disabled: 'disabled' in attributes }));
  const fieldsOf = (model, body) => {
    const root = sandbox.document.createElement('div');
    for (const node of sandbox.projectionFields(model, body)) root.appendChild(node);
    return root;
  };

  check('a projection\'s parameters are one list, each with a tag toggle', () => {
    const { id: hoursId, model: hours } = build(sandbox.PREDEFINED_MODELS.findIndex((m) => m.slug === 'developer-hours'));
    sandbox.setActiveModelId(hoursId);
    const stored = hours()['projection-definitions'].DeveloperHasHoursForWeek;
    eq(cleanProjectionBody(projectionDraftFrom(stored)), stored, 'its arguments, through the editor and back');
    sandbox.state.projDraft = { name: 'DeveloperHasHoursForWeek', body: projectionDraftFrom(stored) };
    const root = fieldsOf(hours(), sandbox.state.projDraft.body);
    eq(textOf(root).includes('+ parameter'), true, 'one door for both');
    eq(tagToggles(root), [
      { checked: true, disabled: false }, { checked: true, disabled: false }, { checked: false, disabled: true },
    ], 'two tags, and an integer argument that can be no tag');

    const declared = hours()['projection-definitions'].DeveloperAllocatedHoursForWeek;
    sandbox.state.projDraft = { name: 'DeveloperAllocatedHoursForWeek', body: projectionDraftFrom(declared) };
    eq(tagToggles(fieldsOf(hours(), sandbox.state.projDraft.body)).every((t) => t.checked && t.disabled), true,
      'a declared projection\'s handlers see only the event: every parameter a tag, and stays one');
    sandbox.setActiveModelId(id);
    sandbox.closeForms();
  });

  check('unticking a saved tag makes it an argument, and moves every read of it', () => {
    const { id: hoursId, model: hours } = build(sandbox.PREDEFINED_MODELS.findIndex((m) => m.slug === 'developer-hours'));
    sandbox.setActiveModelId(hoursId);
    const stored = hours()['projection-definitions'].DeveloperHasHoursForWeek;
    sandbox.state.projDraft = { name: 'DeveloperHasHoursForWeek', body: projectionDraftFrom(stored) };
    const root = fieldsOf(hours(), sandbox.state.projDraft.body);
    const week = findAll(root, (node) => node.tag === 'label' && textOf(node) === ' tag')[1];
    findAll(week, (node) => node.tag === 'input')[0].onchange({ target: { checked: false } });
    const now = hours()['projection-definitions'].DeveloperHasHoursForWeek;
    eq([now.tags.map((t) => t.name), now.arguments.map((a) => a.name)], [['developerId'], ['week', 'hours']],
      'the first argument now');
    const read = lists(hours()['command-definitions'].AllocateHours).conditions[3].leftHandSide;
    eq(Object.keys(read.arguments), ['hours', 'week'], 'the command gives it as an argument');
    eq(sandbox.state.projDraft.body.arguments.map((a) => a.name), ['week', 'hours'], 'and the draft says the same');
    sandbox.setActiveModelId(id);
    sandbox.closeForms();
  });
}

// ---------------------------------------------------------------
// The projection wizard: a new projection is a name, stored with what
// the name suggests, then its editor revealed one step at a time.
// ---------------------------------------------------------------
{
  const { id: courseId, model: course } = build(sandbox.PREDEFINED_MODELS.findIndex((m) => m.slug === 'course-simple'));
  const fieldsOf = (body) => {
    const root = sandbox.document.createElement('div');
    for (const node of sandbox.projectionFields(course(), body)) root.appendChild(node);
    return root;
  };
  const barOf = (root) => findAll(root, (n) => n.tag === 'button' && /→$|^Done$/.test(textOf(n))).map(textOf);
  const sectionsOf = (root) => findAll(root, (n) => n.tag === 'section' && /pstep-/.test(n.className || ''))
    .map((n) => /pstep-(\w+)/.exec(n.className)[1]);
  const create = (label) => {
    sandbox.setActiveModelId(courseId);
    sandbox.closeForms();
    sandbox.state.projWizard = null;
    sandbox.createProjectionFromName(course(), label, (name, draft) => { sandbox.state.projDraft = { name, body: draft }; });
    return sandbox.state.projDraft;
  };
  const advance = () => sandbox.advanceProjectionWizard(course(), sandbox.state.projDraft.body);

  check('a name says what it is likely to be', () => {
    const guess = (name) => sandbox.projectionGuess(course(), name);
    eq(guess('CourseSeatCount'), { kind: 'declared', tags: [{ name: 'courseId', tagType: 'CourseId' }],
      valueType: 'integer', isList: false, initialValue: 0 }, 'a count, kept per what it starts with');
    eq(guess('StudentHasEnrolledExists').valueType, 'boolean', 'whether something exists');
    eq(guess('CourseStatus').initialValue, { enumMember: 'NonExistent' }, 'a status, of the enum its name ends with');
    eq([guess('CourseMemberIds').valueType, guess('CourseMemberIds').isList], [null, false],
      'no MemberId, so no list of one – the type is left as it was');
    eq([guess('CourseStudentIds').valueType, guess('CourseStudentIds').isList], ['StudentId', true], 'a list of ids');
    eq([guess('HasSeatsLeft').kind, guess('HasSeatsLeft').valueType], ['derived', 'boolean'], 'a decision is derived');
    eq(guess('Untitled'), { kind: 'declared', tags: [], valueType: null, isList: false, initialValue: undefined },
      'and nothing at all is guessed from a name that says nothing');
  });

  check('it is stored at once, and revealed from what produces its value', () => {
    const open = create('Course seat count');
    eq(course()['projection-definitions'].CourseSeatCount.tags, [{ name: 'courseId', tagType: 'CourseId' }], 'stored, guesses in place');
    eq(sandbox.state.projWizard, { name: 'CourseSeatCount', at: 'kind', guessed: ['initial', 'partition'] }, 'at the first step');
    const root = fieldsOf(open.body);
    eq(sectionsOf(root), ['kind'], 'only that step');
    eq(barOf(root), ['Continue →'], 'and a way on');
    advance();
    eq(sectionsOf(fieldsOf(open.body)), ['kind', 'partition'], 'one more each time');
    eq(textOf(fieldsOf(open.body)).includes('Guessed from its name'), true, 'saying what was guessed');
  });

  check('an empty partition is skipped as untagged, and handlers are proposed on arrival', () => {
    const open = create('Subscription total');
    advance();
    eq(barOf(fieldsOf(open.body)), ['Skip – untagged – one value for the whole log →'], 'skipping says what it means');
    advance();
    eq(open.body.tags, [], 'and is that answer');
    advance();
    eq(sandbox.state.projWizard.at, 'moves', 'past its initial state');
    eq(sandbox.cleanProjectionBody(open.body).handlers, [
      { event: 'StudentSubscribedToCourse', operation: 'increment', value: 1 },
      { event: 'StudentUnsubscribedFromCourse', operation: 'decrement', value: 1 },
    ], 'the events its name is about, up and down');
  });

  check('the last step proposes a check, and adding it ends the wizard', () => {
    const open = create('Course student ids');
    for (let i = 0; i < 4; i++) advance();
    eq(sandbox.state.projWizard.at, 'check', 'at the check');
    const root = fieldsOf(open.body);
    eq(textOf(root).includes('then CourseStudentIds(CourseId("c1")) == ["s1"]'), true, 'what the first event folds to');
    const before = Object.keys(course()['projection-scenario-definitions'] || {}).length;
    findAll(root, (n) => n.tag === 'button' && textOf(n) === 'Add this check →')[0].onclick();
    eq(Object.keys(course()['projection-scenario-definitions']).length, before + 1, 'added');
    eq(sandbox.state.projWizard, null, 'and the page is the editor again');
  });

  check('a derived projection has no initial state step', () => {
    const open = create('Has seats left');
    eq(!!open.body.derived, true, 'derived, from its name');
    advance();
    advance();
    eq(sandbox.state.projWizard.at, 'moves', 'from its partition straight to what it derives');
    eq(sectionsOf(fieldsOf(open.body)), ['kind', 'partition', 'moves', 'moves'], 'its value shown with it');
    sandbox.state.projWizard = null;
  });

  check('an event its partition does not carry is listed apart, saying why', () => {
    const open = create('Course seat total');
    sandbox.state.projWizard = null;
    open.body.handlers = [{ event: '', operation: 'increment', value: '' }];
    const groups = findAll(fieldsOf(open.body), (n) => n.label !== undefined).map((n) => n.label);
    eq(groups.includes('not tagged by Course id'), true, groups.join(', '));
    sandbox.closeForms();
  });
}

// The schema's own words, checked by the few keywords it uses – enough
// of JSON Schema to say yes or no, not why. An unknown keyword throws,
// so the schema cannot outgrow it unnoticed.
{
  const schema = JSON.parse(fs.readFileSync(path.join(APP, '..', 'dcb-model.schema.json'), 'utf8'));
  const patterns = new Map();
  const matches = (pattern, text) => {
    if (!patterns.has(pattern)) patterns.set(pattern, new RegExp(pattern, 'u'));
    return patterns.get(pattern).test(text);
  };
  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const typeOf = { object: isObject, array: Array.isArray, null: (v) => v === null, integer: Number.isInteger,
    string: (v) => typeof v === 'string', number: (v) => typeof v === 'number', boolean: (v) => typeof v === 'boolean' };
  const ANNOTATIONS = ['$schema', '$id', '$defs', 'title', 'description', 'examples', 'default', 'x-dcb-schema-revision', 'format'];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const keywords = {
    // A value type's schema is JSON Schema itself, checked elsewhere.
    $ref: (ref, value) => !ref.startsWith('#/$defs/') || valid(schema.$defs[ref.slice('#/$defs/'.length)], value),
    type: (types, value) => [].concat(types).some((type) => typeOf[type](value)),
    const: (one, value) => same(one, value),
    enum: (list, value) => list.some((one) => same(one, value)),
    oneOf: (list, value) => list.filter((one) => valid(one, value)).length === 1,
    anyOf: (list, value) => list.some((one) => valid(one, value)),
    allOf: (list, value) => list.every((one) => valid(one, value)),
    not: (one, value) => !valid(one, value),
    pattern: (pattern, value) => typeof value !== 'string' || matches(pattern, value),
    minLength: (n, value) => typeof value !== 'string' || [...value].length >= n,
    maxLength: (n, value) => typeof value !== 'string' || [...value].length <= n,
    minItems: (n, value) => !Array.isArray(value) || value.length >= n,
    maxItems: (n, value) => !Array.isArray(value) || value.length <= n,
    items: (one, value) => !Array.isArray(value) || value.every((entry) => valid(one, entry)),
    required: (names, value) => !isObject(value) || names.every((name) => name in value),
    properties: (properties, value) => !isObject(value)
      || Object.keys(value).every((key) => !Object.prototype.hasOwnProperty.call(properties, key) || valid(properties[key], value[key])),
    additionalProperties: (rest, value, { properties = {} }) => !isObject(value)
      || Object.keys(value).every((key) => Object.prototype.hasOwnProperty.call(properties, key) || valid(rest, value[key])),
  };
  function valid(rule, value) {
    if (typeof rule === 'boolean') return rule;
    return Object.keys(rule).every((keyword) => {
      if (ANNOTATIONS.includes(keyword)) return true;
      if (!keywords[keyword]) throw new Error(`the schema uses "${keyword}", which this check does not know`);
      return keywords[keyword](rule[keyword], value, rule);
    });
  }
  const exported = (model) => JSON.parse(JSON.stringify(sandbox.buildShareEnvelope(model, [])));

  check('every fixture and shipped model is valid against the schema', () => {
    const fixtures = path.join(APP, '..', 'fixtures');
    for (const file of fs.readdirSync(fixtures).filter((one) => one.endsWith('.dcb.json'))) {
      eq(valid(schema, JSON.parse(fs.readFileSync(path.join(fixtures, file), 'utf8'))), true, file);
    }
    sandbox.PREDEFINED_MODELS.forEach((entry, index) => eq(valid(schema, exported(build(index).model())), true, entry.slug));
  });

  // `null` where a value goes, and a loop over list(…): the playground
  // took both and the schema refused them. What it advises against, the
  // schema refuses too.
  const text = ({ on = 'set event.data.seats', derived = 'SeatsOf(courseId) == 1', run = 'emit Held { courseId }' }) => `model "Nulls"
tag type CourseId = string
tag type HoldId = string
record Hold { seats: integer, until?: datetime }
event Held { tag courseId: CourseId, tag holdId?: HoldId, seats?: integer, hold?: Hold }
projection SeatsOf (tag courseId: CourseId): integer = null { on Held ${/^\{/.test(on) ? on : `=> ${on}`} }
projection HoldOf (tag courseId: CourseId, tag holdId: HoldId): integer = null { on Held => set event.data.seats }
derived projection Derived (tag courseId: CourseId): boolean { ${derived} }
command Do(courseId: CourseId) { ${run} }`;
  const opened = (source) => {
    const parsed = sandbox.parseModelSource(source);
    eq(parsed.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message), [], 'it parses');
    const id = sandbox.createDcbModel(parsed.name);
    sandbox.applyModelSource(id, source, { recordOutcomes: true });
    return sandbox.projectState()[id];
  };
  const listsNull = (model) => sandbox.modelAdvisories(model).filter((a) => /lists null/.test(a.message)).length;

  check('the schema takes null where the playground does, and a loop over list(…)', () => {
    const cases = {
      'set null': { on: 'set null' },
      'a branched set null': { on: '{ if event.data.courseId == courseId => set null }' },
      'a handler comparing with null': { on: '{ if event.data.seats != null => set 1 }' },
      'a rule': { run: 'require SeatsOf(courseId) == null else reject "no"\n emit Held { courseId }' },
      'a branch': { run: 'if SeatsOf(courseId) != null => reject "no"\n emit Held { courseId }' },
      'an emitted value': { run: 'emit Held { courseId, holdId: null, seats: null }' },
      'a field of an emitted record': { run: 'emit Held { courseId, hold: { seats: 1, until: null } }' },
      'a where': { run: 'require count(HoldOf(courseId, *) where value == null) == 0 else reject "no"\n emit Held { courseId }' },
      'a derived projection': { derived: 'SeatsOf(courseId) == null' },
      'a loop over a list collection': { run: 'for each holdId in list(HoldOf(courseId, *)) => emit Held { courseId, holdId }' },
      'a filtered one': { run: 'for each holdId in list(HoldOf(courseId, *) where value > 1) => emit Held { courseId, holdId }' },
    };
    for (const [what, parts] of Object.entries(cases)) eq(valid(schema, exported(opened(text(parts)))), true, what);
  });

  check('what the schema refuses, the playground advises', () => {
    const inWhere = opened(text({ run: 'require count(HoldOf(courseId, *) where value in [null, 1]) == 0 else reject "no"\n emit Held { courseId }' }));
    eq(valid(schema, exported(inWhere)), false, 'null in a membership list of a where');
    eq(listsNull(inWhere), 1, 'is advised');
    const short = opened(text({ run: 'for each x in HoldOf(courseId, *) => emit Held { courseId, holdId: x }' }));
    eq(valid(schema, exported(short)), false, 'a loop name of one letter');
    eq(sandbox.modelAdvisories(short).some((a) => /a loop's name "x" must be camelCase, at least two characters/.test(a.message)), true, 'is advised');
  });
}

check('the help names the schema by its own $id, and no scripts to be wary of', () => {
  const { $id } = JSON.parse(fs.readFileSync(path.join(APP, '..', 'dcb-model.schema.json'), 'utf8'));
  const help = JSON.stringify(sandbox.HELP_FAQ);
  eq(help.match(/https:\/\/dcb\.events\/schemas\/model\/v\d+\.json/g), [$id], 'the schema link');
  eq(/asked before it is imported|you see the code/.test(help), false, 'no import gate since 11.0');
});

check('the README names the schema by its own $id', () => {
  const { $id } = JSON.parse(fs.readFileSync(path.join(APP, '..', 'dcb-model.schema.json'), 'utf8'));
  const readme = fs.readFileSync(path.join(APP, '..', 'README.md'), 'utf8');
  eq((readme.match(/https:\/\/dcb\.events\/schemas\/model\/v\d+\.json/g) || []).filter((url) => url !== $id), [],
    'no other version');
  eq(readme.includes($id), true, $id);
});

check('the app is text: no file carries a raw control byte', () => {
  // A literal NUL in index.html once made grep and ripgrep treat the
  // whole page as binary; a separator is spelled '\u0000'.
  for (const file of fs.readdirSync(APP).filter((f) => /\.(js|html|css)$/.test(f))) {
    eq(/[\u0000-\u0008\u000e-\u001f]/.test(fs.readFileSync(path.join(APP, file), 'utf8')), false, file);
  }
});

// ---------------------------------------------------------------
// Keys and dialogs: Escape closes whichever is up, the arrow keys
// never reach the page behind one, and that page is inert meanwhile.
// ---------------------------------------------------------------
{
  const id = sandbox.createDcbModel('Dialog Probe');
  sandbox.setActiveModelId(id);
  const key = (name) => {
    const event = { key: name, defaultPrevented: false, target: {}, preventDefault() { this.defaultPrevented = true; } };
    dispatch('keydown', event);
    return event;
  };

  check('Escape closes Import & Export', () => {
    sandbox.state.importExport = true;
    key('Escape');
    eq(sandbox.state.importExport, false, 'closed');
  });

  check('the arrow keys move no row behind an open dialog', () => {
    const moveRow = sandbox.moveRow;
    let moved = 0;
    sandbox.moveRow = () => { moved += 1; return true; };
    sandbox.state.importExport = true;
    key('ArrowDown');
    sandbox.state.importExport = false;
    eq(moved, 0, 'behind Import & Export');
    key('ArrowDown');
    eq(moved, 1, 'and with nothing open, they do');
    sandbox.moveRow = moveRow;
  });

  check('h() sets no markup and no handler from a string', () => {
    // Markup goes through svg(), the one sink for trusted markup, and a
    // handler is a function – a string would become an attribute the
    // browser runs as code.
    const refused = (attrs) => { try { sandbox.h('span', attrs); return false; } catch { return true; } };
    eq(refused({ html: '<b>x</b>' }), true, 'html');
    eq(refused({ onclick: 'alert(1)' }), true, 'a string handler');
    eq(refused({ onclick: () => {} }), false, 'a function handler');
    eq(typeof sandbox.svg, 'function', 'svg() is the way');
  });

  check('a drag lets go of the window however it ends – a touch scroll cancels it', () => {
    for (const end of ['pointerup', 'pointercancel']) {
      let moves = 0;
      sandbox.trackPointer(() => { moves += 1; });
      dispatch('pointermove', {});
      dispatch(end, {});
      dispatch('pointermove', {});
      eq(moves, 1, `moves after ${end}`);
      eq(['pointermove', 'pointerup', 'pointercancel'].map(listening), [0, 0, 0], `nothing left listening after ${end}`);
    }
  });

  check('a kind colour used as text is one that can be read', () => {
    // The kind colours are tuned for borders and fills; as text on the
    // light page, orange and green fell to 2.8:1 and 3.3:1. Text takes
    // the -text variant, which the dark theme maps back to the kind.
    const css = fs.readFileSync(path.join(APP, 'shared.css'), 'utf8');
    const page = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
    const bare = (css + page).match(/(^|[^-a-z])color: ?var\(--(event|projection)\)/gm) || [];
    eq(bare, [], 'no kind colour as text');
    const root = css.slice(css.indexOf(':root'), css.indexOf('}', css.indexOf(':root')));
    const value = (name) => (root.match(new RegExp(`--${name}: (#[0-9a-f]{6})`)) || [])[1];
    const luminance = (hex) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a, b) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    for (const kind of ['event-text', 'projection-text']) {
      eq(contrast(value(kind), value('bg')) >= 4.5, true, `--${kind} ${value(kind)} on --bg: ${contrast(value(kind), value('bg')).toFixed(2)}`);
    }
  });

  check('a dialog is named by its heading, and its × says what it does', () => {
    const heading = { id: '' };
    const attributes = {};
    const modal = {
      querySelector: (selector) => (selector === 'header h2' ? heading : null),
      getAttribute: (name) => attributes[name] || null,
      setAttribute: (name, value) => { attributes[name] = value; },
    };
    sandbox.labelDialog(modal);
    eq(attributes['aria-labelledby'] !== undefined && attributes['aria-labelledby'] === heading.id, true, 'labelled by its h2');
    const page = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
    eq((page.match(/title: 'Close' \}, '×'\)/g) || []).length, 0, 'every close button is labelled');
  });

  check('the page behind a dialog is inert, and only then', () => {
    const page = {};
    const querySelectorAll = sandbox.document.querySelectorAll;
    sandbox.document.querySelectorAll = (selector) => (selector === sandbox.PAGE_BEHIND ? [page] : querySelectorAll(selector));
    sandbox.state.settings = true;
    sandbox.render();
    eq(page.inert, true, 'inert behind Settings');
    sandbox.state.settings = false;
    sandbox.render();
    eq(page.inert, false, 'and live again once it closes');
    sandbox.document.querySelectorAll = querySelectorAll;
  });

  sandbox.clearActiveModelId();
}

// A model opened from a link is a copy; its first change says so and
// offers a name, once, and only for the model on screen.
{
  const button = (node, label) => findAll(node, (n) => n.tag === 'button' && textOf(n) === label)[0];

  check('a linked copy\'s first change asks for a name, prefilled, once', () => {
    const id = sandbox.openNewModel('Course subscriptions');
    sandbox.markLinkedCopy(id);
    sandbox.state.namePrompt = null;
    addTaggedEvent(id, 'CourseDefined', { properties: [] });
    eq(sandbox.state.namePrompt, { id, draft: 'Course subscriptions' }, 'asked, with the name it has');
    sandbox.state.namePrompt = null;
    addTaggedEvent(id, 'CourseRenamed', { properties: [] });
    eq(sandbox.state.namePrompt, null, 'not asked again');
    eq(sandbox.linkedCopies().includes(id), false, 'no longer marked');
  });

  check('a model not opened from a link, or not on screen, is not asked about', () => {
    const own = sandbox.openNewModel('Own');
    addTaggedEvent(own, 'Started', { properties: [] });
    eq(sandbox.state.namePrompt, null, 'never linked');
    const linked = sandbox.createDcbModel('Elsewhere');
    sandbox.markLinkedCopy(linked);
    addTaggedEvent(linked, 'Started', { properties: [] });
    eq(sandbox.state.namePrompt, null, 'linked, but another model is open');
    eq(sandbox.linkedCopies().includes(linked), false, 'and its chance has passed');
  });

  check('renaming a linked copy answers the question before it is asked', () => {
    const id = sandbox.openNewModel('Example');
    sandbox.markLinkedCopy(id);
    sandbox.renameDcbModel(id, 'Mine');
    eq(sandbox.state.namePrompt, null, 'not asked');
    eq(sandbox.linkedCopies().includes(id), false, 'unmarked');
    eq(sandbox.projectState()[id].name, 'Mine', 'renamed');
  });

  check('Save name renames the copy, Keep name leaves it', () => {
    const id = sandbox.openNewModel('Example');
    sandbox.state.namePrompt = { id, draft: '  My course model ' };
    button(sandbox.namePromptField(sandbox.activeModel()), 'Save name').onclick();
    eq(sandbox.projectState()[id].name, 'My course model', 'trimmed and saved');
    eq(sandbox.state.namePrompt, null, 'closed');
    sandbox.state.namePrompt = { id, draft: 'Something else' };
    button(sandbox.namePromptField(sandbox.activeModel()), 'Keep name').onclick();
    eq(sandbox.projectState()[id].name, 'My course model', 'kept');
    eq(sandbox.state.namePrompt, null, 'closed');
  });

  check('an empty name is refused and the question stays open', () => {
    const id = sandbox.openNewModel('Example');
    sandbox.state.namePrompt = { id, draft: '   ' };
    button(sandbox.namePromptField(sandbox.activeModel()), 'Save name').onclick();
    eq(sandbox.projectState()[id].name, 'Example', 'unchanged');
    eq(sandbox.state.namePrompt, { id, draft: '   ' }, 'still asking');
    sandbox.state.namePrompt = null;
  });

  sandbox.clearActiveModelId();
}

sandbox.URLSearchParams = URLSearchParams;
check('a link carries a packed model or a hosted file’s address, then its options', () => {
  const packed = sandbox.readModelLink('#model=H4sI&surface=code&experimental');
  eq([packed.kind, packed.value, packed.options.get('surface'), packed.options.has('experimental')],
    ['model', 'H4sI', 'code', true], 'packed');
  const raw = 'https://gist.githubusercontent.com/u/1/raw/m.dcb.json?x=1&y=2';
  const hosted = sandbox.readModelLink('#url=' + encodeURIComponent(raw) + '&surface=visual');
  eq([hosted.kind, hosted.value, hosted.options.get('surface')], ['url', raw, 'visual'], 'hosted, encoded');
  eq(sandbox.readModelLink('#url=https://x.test/m.dcb.json').value, 'https://x.test/m.dcb.json', 'hosted, as typed');
  eq(sandbox.readModelLink('#url=%E0%A4%A').value, '%E0%A4%A', 'undecodable: as written');
  eq(sandbox.readModelLink(''), null, 'none');
  eq(sandbox.readModelLink('#overview'), null, 'another fragment');
});

check('a hosted file’s link spells its address as typed, encoded only where it must', () => {
  const gist = 'https://gist.github.com/someone/0f1e';
  eq(sandbox.modelUrlLink(gist), '#url=' + gist, 'legible');
  const query = 'https://x.test/m.dcb.json?a=1&b=2';
  eq(sandbox.modelUrlLink(query), '#url=' + encodeURIComponent(query), 'encoded');
  for (const address of [gist, query, 'https://x.test/a b.dcb.json']) {
    eq(sandbox.readModelLink(sandbox.modelUrlLink(address)).value, address, 'reads back: ' + address);
  }
});

// The address bar's stand-in, as far as these checks need one.
function withAddressBar(hash, body) {
  const { history } = sandbox;
  sandbox.location.hash = hash;
  sandbox.history = { replaceState: (_, __, url) => { sandbox.location.hash = url.includes('#') ? url.slice(url.indexOf('#')) : ''; } };
  try { body(); } finally { sandbox.history = history; sandbox.location.hash = ''; sandbox.dropAddressLink(); }
}

check('From a URL opens the address as this page’s #url= link', () => {
  const replaced = [];
  sandbox.location.replace = (hash) => replaced.push(hash);
  sandbox.openModelAddress('  https://gist.github.com/someone/0f1e ');
  delete sandbox.location.replace;
  eq(replaced, ['#url=https://gist.github.com/someone/0f1e'], 'the link, trimmed');
});

check('a model link stays in the address bar until its model changes', () => {
  store.clear();
  sandbox.bumpLogRevision();
  const linked = sandbox.createDcbModel('Linked');
  const other = sandbox.createDcbModel('Other');
  withAddressBar('#url=https://x.test/m.dcb.json', () => {
    sandbox.linkInAddressBar(linked);
    sandbox.addDefinition('event-definition', other, 'Elsewhere', { properties: [], tags: [] });
    eq(sandbox.location.hash, '#url=https://x.test/m.dcb.json', 'another model’s change leaves it');
    sandbox.addDefinition('event-definition', linked, 'Changed', { properties: [], tags: [] });
    eq(sandbox.location.hash, '', 'its own change drops it');
  });
});

check('a model link leaves the address bar when another model is opened', () => {
  store.clear();
  sandbox.bumpLogRevision();
  const linked = sandbox.createDcbModel('Linked');
  const other = sandbox.createDcbModel('Other');
  withAddressBar('#model=H4sI', () => {
    sandbox.linkInAddressBar(linked);
    sandbox.switchToModel(linked);
    eq(sandbox.location.hash, '#model=H4sI', 'the same model keeps it');
    sandbox.switchToModel(other);
    eq(sandbox.location.hash, '', 'another drops it');
  });
});

check('the export says how to share a hosted file, with this page’s #url= link', () => {
  sandbox.location.origin = 'https://dcb.events';
  sandbox.location.pathname = '/playground/';
  eq(textOf(sandbox.hostedFileHint()).includes('https://dcb.events/playground/#url='), true, 'the link to complete');
  sandbox.state.helpPage = 'faq';
  eq(textOf(sandbox.helpModal()).includes('https://dcb.events/playground/#url='), true, 'and the FAQ');
  sandbox.state.helpPage = 'start';
  delete sandbox.location.origin;
  sandbox.location.pathname = '/';
});

// Comparing two models: what changed between them, by kind and name.
function twoModels(...slugs) {
  store.clear();
  sandbox.bumpLogRevision();
  const ids = slugs.map((slug) => loadPredefinedModel(sandbox.PREDEFINED_MODELS.findIndex((m) => m.slug === slug)));
  return ids.map((id) => projectState()[id]);
}

check('a comparison names what was added, changed and removed, by kind', () => {
  const [simple, tenant] = twoModels('course-simple', 'course-tenant');
  const diff = sandbox.diffDefinitions(simple, tenant);
  eq(diff.name, { from: 'Course Example (simple)', to: 'Course Example (with sequence and tenant)' }, 'the name');
  const types = diff.kinds['custom-type-definition'];
  eq(types.added, ['TenantId', 'CourseNumber'], 'types added, in the order the newer side has them');
  eq(types.changed, ['CourseId'], 'a type changed');
  eq(types.unchanged, ['CourseStatus', 'StudentId'], 'types the same');
  eq(diff.kinds['event-definition'].added, ['TenantRegistered'], 'an event added');
  eq(diff.kinds['event-definition'].changed, ['CourseDefined'], 'an event changed');
  eq(diff.kinds['projection-definition'].added, ['CourseNumbering', 'TenantExists', 'TenantCourseNumbering'], 'projections added');
  eq(diff.kinds['command-definition'].changed, ['DefineCourse'], 'a command changed');
  eq(diff.kinds['command-definition'].added, ['RegisterTenant'], 'a command added');
  for (const kind of Object.keys(diff.kinds)) eq(diff.kinds[kind].removed, [], `${kind}: nothing removed`);
});

check('a comparison read the other way round swaps added for removed', () => {
  const [simple, tenant] = twoModels('course-simple', 'course-tenant');
  const back = sandbox.diffDefinitions(tenant, simple);
  eq(back.kinds['command-definition'].removed, ['RegisterTenant'], 'removed, in the order the older side had them');
  eq(back.kinds['command-definition'].added, [], 'nothing added');
  eq(back.kinds['command-definition'].changed, ['DefineCourse'], 'changed either way');
});

check('a model compared with itself has no changes, and the same name reads as none', () => {
  const [simple] = twoModels('course-simple');
  const diff = sandbox.diffDefinitions(simple, simple);
  eq(diff.name, null, 'no name change');
  for (const [kind, entry] of Object.entries(diff.kinds)) {
    eq([entry.added, entry.changed, entry.removed, entry.reordered], [[], [], [], false], kind);
  }
});

check('a body equal up to its spelling is unchanged, and an order of its own is a reordering', () => {
  const [simple] = twoModels('course-simple');
  const events = simple['event-definitions'];
  const names = Object.keys(events);
  const respelled = { ...simple, 'event-definitions': Object.fromEntries([...names].reverse().map((name) => [name, events[name]])) };
  const diff = sandbox.diffDefinitions(simple, respelled).kinds['event-definition'];
  eq([diff.changed, diff.reordered], [[], true], 'the same events, in another order');
  eq(diff.unchanged, [...names].reverse(), 'listed in the newer side’s order');
});

check('scenarios are compared too, keyed by their id', () => {
  const [simple] = twoModels('course-simple');
  const kinds = Object.keys(sandbox.diffDefinitions(simple, simple).kinds);
  eq(kinds.includes('scenario-definition') && kinds.includes('projection-scenario-definition'), true, kinds.join(', '));
});

check('a file read for comparing is built the way an import builds it, and the log never sees it', () => {
  const [, tenant] = twoModels('course-simple', 'course-tenant');
  const before = sandbox.loadEvents().length;
  const revision = sandbox.logRevisionNow();
  const appended = [];
  let watching = true;
  sandbox.onAppend((from, events) => { if (watching) appended.push(...events); });
  const { model, skipped } = sandbox.modelFromEnvelope(JSON.parse(JSON.stringify(sandbox.buildShareEnvelope(tenant))));
  eq(sandbox.loadEvents().length, before, 'nothing appended to the log');
  eq(sandbox.logRevisionNow(), revision, 'and no cache of the real log was invalidated');
  watching = false;
  eq(appended, [], 'and nobody was told of an append');
  eq(skipped, [], 'nothing skipped');
  eq(model.name, tenant.name, 'its name');
  const diff = sandbox.diffDefinitions(tenant, model);
  for (const [kind, entry] of Object.entries(diff.kinds)) eq([entry.added, entry.changed, entry.removed], [[], [], []], kind);
  eq(Object.keys(projectState()).length, 2, 'no third model');
});

check('a file read for comparing reports what it could not read, and a malformed one is refused', () => {
  const [simple] = twoModels('course-simple');
  const envelope = JSON.parse(JSON.stringify(sandbox.buildShareEnvelope(simple)));
  envelope.eventDefinitions.push({ name: 'Broken', properties: 'not a list' });
  const { skipped } = sandbox.modelFromEnvelope(envelope);
  eq(skipped.map((s) => s.name), ['Broken'], 'the one that failed the structural gate');
  let message = '';
  try { sandbox.modelFromEnvelope({ name: 'X' }); } catch (error) { message = error.message; }
  eq(message !== '', true, 'refused, with a reason');
  eq(sandbox.loadEvents().length > 0 && Object.keys(projectState()).length, 1, 'the log is as it was');
});

check('nothing keeps a shipped model or a fixture from running outside the playground', () => {
  const [simple] = twoModels('course-simple');
  for (const shipped of sandbox.PREDEFINED_MODELS) {
    const id = loadPredefinedModel(sandbox.PREDEFINED_MODELS.indexOf(shipped));
    eq(sandbox.executionBlockers(projectState()[id]), [], shipped.slug);
  }
  const fixtures = path.join(__dirname, '..', 'fixtures');
  for (const file of fs.readdirSync(fixtures)) {
    const { model, skipped } = sandbox.modelFromEnvelope(JSON.parse(fs.readFileSync(path.join(fixtures, file), 'utf8')));
    eq(sandbox.executionBlockers(model, skipped), [], file);
  }
  eq(simple.name, 'Course Example (simple)', 'the model loaded first is untouched');
});

check('a skipped definition, a defective one and a tag named like an argument keep a model from running', () => {
  const [simple] = twoModels('course-simple');
  const envelope = JSON.parse(JSON.stringify(sandbox.buildShareEnvelope(simple)));
  envelope.eventDefinitions.push({ name: 'Broken', properties: 'not a list' });
  envelope.commandDefinitions[0].steps.find((step) => step.name)['name'] = 'CourseInvented';
  const status = envelope.projectionDefinitions.find((p) => p.name === 'CourseStatus');
  status.arguments = [{ name: 'courseId', propertyType: 'CourseId', isOptional: false, isList: false }];
  const { model, skipped } = sandbox.modelFromEnvelope(envelope);
  const blockers = sandbox.executionBlockers(model, skipped);
  eq([blockers[0].kind, blockers[0].name], ['event-definition', 'Broken'], 'what the import skipped, first');
  const has = (kind, name, message) => blockers.some((b) => b.kind === kind && b.name === name && (!message || b.message === message));
  eq(has('command-definition', 'DefineCourse'), true, 'a command publishing an event the model lacks');
  eq(has('projection-definition', 'CourseStatus', '"courseId" is a tag and an argument'), true, 'the clash');
  eq(blockers.every((b) => typeof b.message === 'string' && b.message !== ''), true, 'each with a reason');
  eq(sandbox.modelAdvisories(model).length > 0, true, 'the playground still only advises');
});

check('a planned query is one item per tag set, as the store is asked, naming the reads behind it', () => {
  const [simple] = twoModels('course-simple');
  const subscribe = sandbox.commandPlan(sandbox.boundarySummary(simple, simple['command-definitions'].SubscribeStudentToCourse)).calls;
  eq(subscribe.length, 1, 'one query');
  eq(subscribe[0].map((item) => item.tags), [['CourseId:{courseId}'], ['StudentId:{studentId}']], 'two items, by tag set');
  eq(subscribe[0][0].types.includes('CourseDefined') && subscribe[0][0].types.includes('StudentSubscribedToCourse'), true,
    'the types of every read under that tag');
  eq(subscribe[0][0].from.length > 1, true, `several reads behind the course item: ${subscribe[0][0].from.join(', ')}`);
  const { id } = build('course-schedules');
  const schedules = projectState()[id];
  const reschedule = sandbox.commandPlan(sandbox.boundarySummary(schedules, schedules['command-definitions'].RescheduleCourse));
  eq(reschedule.after, 'head', 'a chain takes head first');
  eq(reschedule.calls.map((query) => query.map((item) => item.tags)), [
    [['CourseId:{courseId}']],
    [['StudentId:{each course.subscribedStudentIds}']],
    [['CourseId:{each students.subscribedCourseIds}']],
  ], 'a chain: one query per call, its placeholders saying where the values come from');
  eq(reschedule.calls[1][0].fannedOut, true, 'a fan-out says so');
});

check('boundaries compared per command: what each now reads, and a read that lost its tags', () => {
  const [simple, tenant] = twoModels('course-simple', 'course-tenant');
  const byName = Object.fromEntries(sandbox.compareBoundaries(simple, tenant).map((c) => [c.name, c]));
  const define = byName.DefineCourse;
  eq(define.status, 'changed', 'DefineCourse changed');
  eq(define.items.filter((i) => i.mark === 'removed').map((i) => [i.types, i.tags]),
    [[['CourseArchived', 'CourseDefined'], ['CourseId:{courseId}']]], 'the read it dropped');
  eq(define.items.filter((i) => i.mark === 'added').map((i) => [i.types, i.tags]), [
    [['CourseDefined'], []],
    [['CourseDefined'], ['TenantId:{tenantId}']],
    [['TenantRegistered'], ['TenantId:{tenantId}']],
  ], 'the reads it gained');
  eq(define.lostTags, [['CourseDefined']], 'CourseDefined, read by courseId before, is read untagged now');
  eq(byName.RegisterTenant.status, 'added', 'a new command');
  eq(byName.ChangeCourseCapacity.status, 'same', 'the same boundary');
  eq(byName.ChangeCourseCapacity.items.every((i) => i.mark === 'same'), true, 'every read the same');
  const back = Object.fromEntries(sandbox.compareBoundaries(tenant, simple).map((c) => [c.name, c]));
  eq(back.DefineCourse.lostTags, [], 'narrowing loses nothing');
  eq(back.RegisterTenant.status, 'removed', 'and the other way round, removed');
});

check('problems compared: the ones a change introduced and the ones it fixed', () => {
  const [simple] = twoModels('course-simple');
  const broken = JSON.parse(JSON.stringify(simple));
  broken['event-definitions'].CourseArchived.properties.push({ name: 'reason', propertyType: 'NoSuchType', isOptional: false, isList: false });
  const delta = sandbox.compareProblems(simple, broken);
  eq(delta.introduced.map((p) => p.name), ['CourseArchived'], 'introduced');
  eq(delta.fixed, [], 'nothing fixed');
  eq(sandbox.compareProblems(broken, simple).fixed.map((p) => p.name), ['CourseArchived'], 'fixed the other way round');
});

// The Compare page itself: offered behind the flag, a picker until
// something is chosen, then the three tabs over what model.js derives.
function comparePage(model) {
  const main = sandbox.document.createElement('div');
  sandbox.renderCompare(model, main);
  return main;
}

check('Compare is offered with the experimental flag only', () => {
  const [simple] = twoModels('course-simple');
  const offered = () => sandbox.paletteEntries(simple).some((e) => e.label === 'Compare with…');
  store.delete('dcb-playground:experimental');
  eq(offered(), false, 'not without the flag');
  store.set('dcb-playground:experimental', 'on');
  eq(offered(), true, 'with it');
});

check('Compare opens on the picker, and a model chosen there is compared tab by tab', () => {
  const [simple, tenant] = twoModels('course-simple', 'course-tenant');
  sessionStore.clear();
  Object.assign(sandbox.state, { view: 'compare', compareTab: 'overview', compareSwap: false, comparePicking: false, compareFocus: null });
  const picker = textOf(comparePage(tenant));
  for (const heading of ['This model, earlier', 'Another model', 'A file']) eq(picker.includes(heading), true, heading);
  const option = findAll(comparePage(tenant), (n) => n.tag === 'button' && textOf(n) === simple.name)[0];
  eq(Boolean(option), true, 'the other model is offered');
  sandbox.setActiveModelId(tenant.id);
  option.onclick();
  const overview = textOf(comparePage(tenant));
  eq(overview.includes('Course Example (simple)') && overview.includes('Boundaries'), true, 'the comparison, with its tabs');
  eq(overview.includes('grew to every instance'), true, 'the widened boundary called out');
  sandbox.state.compareTab = 'boundaries';
  const boundaries = textOf(comparePage(tenant));
  eq(boundaries.includes('untagged') && boundaries.includes('TenantRegistered'), true, 'what DefineCourse reads now');
  sandbox.state.compareTab = 'code';
  eq(textOf(comparePage(tenant)).includes('alias courseNumbering = CourseNumbering()'), true, 'and the text');
  sandbox.state.compareTab = 'overview';
});

check('this model as the tab began is compared with what was changed since', () => {
  const [simple] = twoModels('course-simple');
  sessionStore.clear();
  sandbox.setActiveModelId(simple.id);
  addDefinition('event-definition', simple.id, 'CourseRenamed', { properties: [], tags: [] });
  const now = projectState()[simple.id];
  eq(sandbox.earlierVersions(now).length, 1, 'one step to go back to');
  sandbox.chooseComparison(now, { kind: 'revision', first: true });
  const found = sandbox.comparison(now);
  eq(found.diff.kinds['event-definition'].added, ['CourseRenamed'], 'the event added since');
  eq(textOf(comparePage(now)).includes('this model as you opened it'), true, 'named as what it is');
});

check('a choice that no longer resolves is dropped and the picker opens again', () => {
  const [simple, tenant] = twoModels('course-simple', 'course-tenant');
  sessionStore.clear();
  sandbox.chooseComparison(tenant, { kind: 'model', id: simple.id });
  eq(Boolean(sandbox.comparison(tenant)), true, 'compared');
  sandbox.deleteDcbModel(simple.id);
  eq(sandbox.comparison(projectState()[tenant.id]), null, 'gone with the model');
  eq(sandbox.compareChoiceFor(tenant.id), null, 'and forgotten');
});

check('a model without its last events, whatever other models appended since', () => {
  const [simple, tenant] = twoModels('course-simple', 'course-tenant');
  addDefinition('event-definition', simple.id, 'CourseRenamed', { properties: [], tags: [] });
  addDefinition('event-definition', tenant.id, 'TenantRenamed', { properties: [], tags: [] });
  const earlier = sandbox.modelWithoutLast(simple.id, 1);
  eq('CourseRenamed' in earlier['event-definitions'], false, 'not yet there');
  eq('CourseRenamed' in projectState()[simple.id]['event-definitions'], true, 'there now');
  eq(sandbox.modelWithoutLast(simple.id, sandbox.loadEvents().length), null, 'before it existed');
});

// The History page: this model's steps in this tab, newest first, each
// one a place to go back – or forward – to.
function historyPage(model) {
  const main = sandbox.document.createElement('div');
  sandbox.renderHistory(model, main);
  return main;
}
const historyRows = (page) => findAll(page, (n) => /\bhist-row\b/.test(n.className || ''));

check('History is offered without the experimental flag', () => {
  const [simple] = twoModels('course-simple');
  store.delete('dcb-playground:experimental');
  eq(sandbox.paletteEntries(simple).some((e) => e.label === 'History'), true, 'in quick open');
  store.set('dcb-playground:experimental', 'on');
});

check('History says so when nothing was changed yet', () => {
  const [simple] = twoModels('course-simple');
  sessionStore.clear();
  eq(textOf(historyPage(simple)).includes('No changes since you opened this model'), true, 'the empty state');
});

check('History lists each step by what it did, newest first, down to where it was opened', () => {
  const [simple] = twoModels('course-simple');
  sessionStore.clear();
  sandbox.setActiveModelId(simple.id);
  sandbox.run(() => addDefinition('event-definition', simple.id, 'CourseRenamed', { properties: [], tags: [] }));
  sandbox.run(() => sandbox.renameDefinition('event-definition', simple.id, 'CourseRenamed', 'CourseRetitled'));
  sandbox.asAgent(() => sandbox.removeDefinition('event-definition', simple.id, 'CourseRetitled'));
  const rows = historyRows(historyPage(projectState()[simple.id])).map(textOf);
  eq(rows.length, 4, 'three steps and where it was opened');
  eq(rows[0].includes('Removed') && rows[0].includes('Agent') && rows[0].includes('You are here'), true, rows[0]);
  eq(rows[1].includes('Renamed') && rows[1].includes('CourseRetitled') && rows[1].includes('was CourseRenamed'), true, rows[1]);
  eq(rows[2].includes('Added') && rows[2].includes('CourseRenamed'), true, rows[2]);
  eq(rows[3].includes('Opened'), true, rows[3]);
  const agentRow = historyRows(historyPage(projectState()[simple.id]))[0];
  eq(/\bby-agent\b/.test(agentRow.className), true, 'an agent\'s step is marked as such');
});

check('a row goes back to its version, and what it went past waits above "now"', () => {
  const [simple] = twoModels('course-simple');
  sessionStore.clear();
  sandbox.setActiveModelId(simple.id);
  for (const name of ['OneHappened', 'TwoHappened', 'ThreeHappened']) {
    sandbox.run(() => addDefinition('event-definition', simple.id, name, { properties: [], tags: [] }));
  }
  const events = () => Object.keys(projectState()[simple.id]['event-definitions']);
  const before = events();
  historyRows(historyPage(projectState()[simple.id]))[2].onclick();
  eq(before.filter((name) => !events().includes(name)), ['TwoHappened', 'ThreeHappened'], 'back to after the first');
  const page = historyPage(projectState()[simple.id]);
  eq(textOf(page).includes('Undone'), true, 'what was undone is listed');
  const rows = historyRows(page);
  eq(/\bfuture\b/.test(rows[0].className) && /\bfuture\b/.test(rows[1].className), true, 'above now');
  rows[0].onclick();
  eq(events(), before, 'and forward again, all the way');
});

check('a text applied as code reads as one step of many changes', () => {
  const [simple] = twoModels('course-simple');
  sessionStore.clear();
  sandbox.setActiveModelId(simple.id);
  sandbox.run(() => {
    sandbox.markStepVia('code');
    addDefinition('event-definition', simple.id, 'AppliedOne', { properties: [], tags: [] });
    addDefinition('event-definition', simple.id, 'AppliedTwo', { properties: [], tags: [] });
  });
  const row = textOf(historyRows(historyPage(projectState()[simple.id]))[0]);
  eq(row.includes('Applied code') && row.includes('2 changes'), true, row);
});

check('an earlier version is compared with the current one only with the flag', () => {
  const [simple] = twoModels('course-simple');
  sessionStore.clear();
  sandbox.setActiveModelId(simple.id);
  sandbox.run(() => addDefinition('event-definition', simple.id, 'CompareMe', { properties: [], tags: [] }));
  const compareButton = () => findAll(historyRows(historyPage(projectState()[simple.id]))[1],
    (n) => n.tag === 'button' && textOf(n) === 'Compare')[0];
  store.delete('dcb-playground:experimental');
  eq(Boolean(compareButton()), false, 'not without the flag');
  store.set('dcb-playground:experimental', 'on');
  compareButton().onclick({ stopPropagation() {} });
  eq(sandbox.state.view, 'compare', 'Compare opens');
  eq(sandbox.comparison(projectState()[simple.id]).other.label, 'this model as you opened it', 'against that version');
  sandbox.state.view = 'overview';
});

check('a history dropped because the model changed elsewhere says so', () => {
  const [simple] = twoModels('course-simple');
  sessionStore.clear();
  sandbox.setActiveModelId(simple.id);
  sandbox.run(() => addDefinition('event-definition', simple.id, 'Mine', { properties: [], tags: [] }));
  const events = JSON.parse(store.get(sandbox.EVENT_LOG_KEY));
  events.push({ sequence: events.length, timestamp: 'elsewhere', type: 'event-definition-added',
    data: { 'dcb-model-id': simple.id, name: 'Theirs', body: { properties: [], tags: [] } } });
  store.set(sandbox.EVENT_LOG_KEY, JSON.stringify(events));
  sandbox.bumpLogRevision();
  sandbox.undo();
  const page = textOf(historyPage(projectState()[simple.id]));
  eq(page.includes('was changed elsewhere'), true, 'the banner');
  sandbox.run(() => addDefinition('event-definition', simple.id, 'Again', { properties: [], tags: [] }));
  eq(textOf(historyPage(projectState()[simple.id])).includes('From here'), true, 'and where it starts again');
});

// ---------------------------------------------------------------
// A projection's lifecycle: an enum projection read as a state
// machine, worked out from its handlers and the rules that read it.
// ---------------------------------------------------------------
{
  const { lifecycleOf, lifecycleMachine, lifecycleMovements } = sandbox;
  const fromText = (text) => {
    store.clear();
    sandbox.bumpLogRevision();
    store.set('dcb-playground:experimental', 'on');
    const id = sandbox.createDcbModel('Lifecycle cases');
    sandbox.applyModelSource(id, text);
    return projectState()[id];
  };
  const arrows = (machine) => machine.transitions
    .map((t) => `${t.sources.map(String).join('|')} -${t.event}-> ${t.target}${t.conventional ? ' (conventional)' : ''}`);
  const allowedIn = (machine, state) => machine.perState
    .find((entry) => entry.state === state).commands.map((entry) => entry.command);

  // Every case the derivation has to tell apart, in one model.
  const CASES = `model "Lifecycle cases"

enum Status { Fresh, Open, Closed, Lost }
tag type ThingId = string

event Opened { tag thingId: ThingId }
event Closed { tag thingId: ThingId }
event Moved { tag thingId: ThingId, status: Status }
event Reopened { tag thingId: ThingId }
event Forgotten { tag thingId: ThingId }

projection ThingStatus (tag thingId: ThingId): Status = Fresh {
  on Opened => set Open
  on Closed => set Closed
  on Moved => set event.data.status
  on Reopened => set Open
  on Forgotten => set Lost
}

projection Openings (tag thingId: ThingId): integer = 0 {
  on Opened => increment 1
}

command OpenThing(thingId: ThingId) {
  emit Opened { thingId }
}

command CloseExpected(thingId: ThingId, expected: Status) {
  require ThingStatus(thingId) == expected
    else reject "Not as expected"

  emit Closed { thingId }
}

command CloseBoth(a: ThingId, b: ThingId) {
  require ThingStatus(a) == Open
    else reject "A is not open"
  require ThingStatus(b) == Open
    else reject "B is not open"

  emit Closed { thingId: a }
}

command ReopenThing(thingId: ThingId) {
  require ThingStatus(thingId) == Closed
    else reject "Not closed"

  emit Reopened { thingId }
}

command MoveThing(thingId: ThingId, status: Status) {
  emit Moved { thingId, status }
}
`;

  check('an enum or a boolean is a machine, anything else with handlers moves, a derived one has none', () => {
    const simple = build('course-simple').model();
    eq(lifecycleOf(simple, simple['projection-definitions'].CourseStatus),
      { kind: 'enum', states: ['NonExistent', 'Existent', 'Archived'] }, 'an enum one');
    eq(lifecycleOf(simple, simple['projection-definitions'].StudentExists),
      { kind: 'boolean', states: [false, true] }, 'a boolean one');
    eq(lifecycleOf(simple, simple['projection-definitions'].CourseCapacity), { kind: 'movements' }, 'a number moves');
    eq(lifecycleOf(simple, { ...simple['projection-definitions'].CourseStatus, isList: true }), { kind: 'movements' },
      'and so does a list of states');
    const groups = build('course-groups').model();
    eq(!!lifecycleOf(groups, sandbox.projectionsOf(groups)['Course.status']), true, 'grouped ones too');
    const derived = build('content-decisions-derived').model();
    eq(lifecycleOf(derived, derived['projection-definitions'].DocumentHasPendingChanges), null, 'not a derived one');
    eq(lifecycleMachine(simple, 'CourseCapacity'), null, 'no machine for what only moves');
    eq(lifecycleMovements(simple, 'CourseStatus'), null, 'and no movements for a machine');
  });

  check('a boolean machine: false and true, guarded by is true and is false', () => {
    const machine = lifecycleMachine(build('course-groups').model(), 'Student.exists');
    eq(machine.states, [false, true], 'two states');
    eq(machine.initial, false, 'starting false');
    eq(arrows(machine), ['false -StudentRegistered-> true'], 'registering is the one arrow');
    eq(machine.terminal, [true], 'and nothing unregisters');
    eq(allowedIn(machine, false), ['RegisterStudent'], 'is false');
    eq(allowedIn(machine, true), ['SubscribeStudentToCourse'], 'is true');
  });

  check('a number moves: each handler, who appends its event, and their rules over it', () => {
    const model = build('course-simple').model();
    const moves = lifecycleMovements(model, 'CourseSubscriptionCount');
    eq(moves.initial, 0, 'it starts at its initial value');
    const rows = moves.handlers.map((handler) => ({
      event: handler.event, operation: handler.operation,
      by: handler.appendedBy.map((entry) => [entry.command, entry.rules.map(sandbox.conditionText)]),
    }));
    eq(rows, [
      { event: 'StudentSubscribedToCourse', operation: 'increment',
        by: [['SubscribeStudentToCourse', ['CourseSubscriptionCount(courseId) < CourseCapacity(courseId)']]] },
      { event: 'StudentUnsubscribedFromCourse', operation: 'decrement', by: [['UnsubscribeStudentFromCourse', []]] },
    ], 'one row per handler, with the rules over it');
    eq(moves.readers.map((entry) => [entry.command, entry.rules.map(sandbox.conditionText)]),
      [['ChangeCourseCapacity', ['CourseSubscriptionCount(courseId) <= newCapacity']]], 'and who only reads it');
    eq(lifecycleMovements(model, 'CourseCapacity').readers.map((entry) => entry.command), ['SubscribeStudentToCourse'],
      'read on the other side of a rule too');
  });

  check('a grouped list moves through its group alias', () => {
    const moves = lifecycleMovements(build('course-groups').model(), 'Course.subscribedStudentIds');
    eq(moves.handlers.map((handler) => [handler.operation, handler.appendedBy.map((entry) => entry.rules.length)]),
      [['append', [1]], ['remove', [1]]], 'contains and not contains');
  });

  check('what nobody appends is said', () => {
    const moves = lifecycleMovements(fromText(CASES), 'Openings');
    eq(moves.handlers[0].appendedBy.map((entry) => entry.command), ['OpenThing'], 'appended by OpenThing');
    const text = swap(CASES, 'command OpenThing(thingId: ThingId) {\n  emit Opened { thingId }\n}\n', '');
    eq(lifecycleMovements(fromText(text), 'Openings').handlers[0].appendedBy, [], 'and by nobody once it is gone');
  });

  check('a guarded machine: each handler an arrow, from the states its publishers require', () => {
    const machine = lifecycleMachine(build('course-simple').model(), 'CourseStatus');
    eq(machine.states, ['NonExistent', 'Existent', 'Archived'], 'the members, in declared order');
    eq(machine.initial, 'NonExistent', 'starting where the projection does');
    eq(arrows(machine), ['NonExistent -CourseDefined-> Existent', 'Existent -CourseArchived-> Archived'], 'the arrows');
    eq(machine.terminal, ['Archived'], 'Archived is where it ends');
    eq(machine.neverSet, [], 'every state is reached');
    eq(allowedIn(machine, 'NonExistent'), ['DefineCourse'], 'what may run before it exists');
    eq(allowedIn(machine, 'Existent').length, 4, 'and while it does');
    eq(allowedIn(machine, 'Archived'), [], 'and nothing once archived');
  });

  check('an unguarded arrow back to the initial state comes from every other state reached', () => {
    const { id, model } = build('course-simple');
    addDefinition('projection-definition', id, 'Exists', {
      tags: [], valueType: 'boolean', isList: false, initialValue: false,
      handlers: [
        { event: 'CourseDefined', operation: 'set', value: true },
        { event: 'CourseArchived', operation: 'set', value: false },
      ],
    });
    const machine = lifecycleMachine(model(), 'Exists');
    eq(arrows(machine), ['false -CourseDefined-> true (conventional)', 'true -CourseArchived-> false (conventional)'],
      'archiving leads back, from true');
    eq(machine.terminal, [], 'so true is no end');
  });

  check('a grouped projection is read through its group alias alike', () => {
    const machine = lifecycleMachine(build('course-groups').model(), 'Course.status');
    eq(arrows(machine), ['NonExistent -CourseDefined-> Existent', 'Existent -CourseArchived-> Archived'], 'the same arrows');
  });

  check('a null initial value is a state of its own, which `== null` requires', () => {
    const machine = lifecycleMachine(build('developer-hours').model(), 'ProjectStatus');
    eq(machine.states, [null, 'Active', 'Archived'], 'the empty state first');
    eq(machine.initial, null, 'and it starts there');
    eq(arrows(machine), ['null -ProjectAdded-> Active', 'Active -ProjectArchived-> Archived'], 'the arrows');
  });

  check('several states a rule allows are several sources', () => {
    const machine = lifecycleMachine(build('content-decisions-boundary').model(), 'DocumentLifecycle');
    eq(arrows(machine).filter((a) => /DocumentPublished|DocumentArchived/.test(a)), [
      'Draft|Published -DocumentPublished-> Published',
      'Draft|Published -DocumentArchived-> Archived',
    ], 'each state the rule names, a source');
  });

  check('what cannot be read is said, not drawn', () => {
    const machine = lifecycleMachine(fromText(CASES), 'ThingStatus');
    eq(arrows(machine), [
      'Fresh -Opened-> Open (conventional)',
      'Fresh -Closed-> Closed (conventional)',
      'Closed -Reopened-> Open',
      'Fresh -Forgotten-> Lost (conventional)',
    ], 'a rule narrows where its command moves from; the rest is drawn from the start');
    eq(machine.transitions.find((t) => t.event === 'Opened').unguarded, ['OpenThing'], 'nothing guards opening');
    eq(machine.transitions.find((t) => t.event === 'Forgotten').unpublished, true, 'nobody records Forgotten');
    eq(machine.opaque, ['Moved'], 'a state taken from event data has no arrow');
    eq(machine.unplaced, [
      { command: 'CloseExpected', reason: 'unreadable' },
      { command: 'CloseBoth', reason: 'ambiguous' },
    ], 'a guard against a parameter, and two things read at once');
    eq(machine.terminal, [], 'and with any of that, no state is claimed to be the end');
    eq(allowedIn(machine, 'Fresh'), ['OpenThing', 'MoveThing'], 'unguarded commands run anywhere');
    eq(allowedIn(machine, 'Closed'), ['OpenThing', 'ReopenThing', 'MoveThing'], 'a rule narrows where one runs');
    eq(machine.perState[0].commands.find((c) => c.command === 'MoveThing').unguarded, true, 'and is marked');
  });

  check('a state nothing sets is said to be never set', () => {
    const machine = lifecycleMachine(fromText(swap(CASES, '  on Forgotten => set Lost\n', '')), 'ThingStatus');
    eq(machine.neverSet, ['Lost'], 'declared but never reached');
  });

  check('a fan-out read cannot say which instance moves', () => {
    const text = swap(CASES, 'command MoveThing(thingId: ThingId, status: Status) {\n',
      'command MoveThing(thingId: ThingId, status: Status, others: ThingId[]) {\n'
      + '  require ThingStatus(each others) == Open\n    else reject "Not all open"\n\n');
    eq(lifecycleMachine(fromText(text), 'ThingStatus').unplaced.map((u) => u.command), ['CloseExpected', 'CloseBoth', 'MoveThing'],
      'read through each');
  });

  check('a projection with no handlers yet is all states and no arrows', () => {
    // The body is the draft's: the tab draws what is being edited.
    const machine = lifecycleMachine(fromText(CASES), 'ThingStatus', {
      tags: [{ name: 'thingId', tagType: 'ThingId' }],
      valueType: 'Status', isList: false, initialValue: { enumMember: 'Fresh' }, handlers: [],
    });
    eq(machine.transitions, [], 'no arrows');
    eq(machine.neverSet, ['Open', 'Closed', 'Lost'], 'and nothing but the start reached');
  });

  check('the Lifecycle tab is offered only where there is a lifecycle', () => {
    const { id, model } = build('course-simple');
    sandbox.setActiveModelId(id);
    const tabsFor = (name) => {
      const main = sandbox.document.createElement('div');
      sandbox.state.view = 'projections';
      sandbox.state.projDraft = { name, body: projectionDraftFrom(model()['projection-definitions'][name]) };
      sandbox.state.projTab = 'definition';
      sandbox.renderProjections(model(), main);
      return findAll(main, (n) => n.tag === 'button' && /\btab\b/.test(n.className || '')).map(textOf);
    };
    eq(tabsFor('CourseStatus').includes('Lifecycle'), true, 'on an enum projection');
    eq(tabsFor('CourseCapacity').includes('Lifecycle'), true, 'and on a number');
    sandbox.state.projTab = 'lifecycle';
    sandbox.state.projDraft = { name: 'CourseStatus', body: projectionDraftFrom(model()['projection-definitions'].CourseStatus) };
    const main = sandbox.document.createElement('div');
    sandbox.renderProjections(model(), main);
    const text = textOf(main);
    eq(text.includes('Course defined') || text.includes('CourseDefined'), true, `the machine is drawn: ${text.slice(0, 200)}`);
    eq(text.includes('terminal'), true, 'with its end marked');
    sandbox.state.projDraft = { name: 'CourseCapacity', body: projectionDraftFrom(model()['projection-definitions'].CourseCapacity) };
    const moves = sandbox.document.createElement('div');
    sandbox.renderProjections(model(), moves);
    const said = textOf(moves);
    eq(said.includes('starts at') && said.includes('Read by rules'), true, `the movements are listed: ${said.slice(0, 300)}`);
    sandbox.state.projDraft = null;
    sandbox.state.projTab = 'definition';
  });
}

// ---------------------------------------------------------------
// Branched handlers (11.0): every page shows them, the Lifecycle tab
// draws an arm as an arrow under its condition, and an edit on the
// page never flattens or drops one.
// ---------------------------------------------------------------
{
  const BRANCHES = `model "Branches"

tag type AccountId = string
enum State { Released, Booked }

event MoneyTransferred { tag from: AccountId, tag to: AccountId, amount: integer }
event SeatsMarked { tag accountId: AccountId, seats: integer }
event AccountOpened { tag accountId: AccountId }

projection Balance (tag accountId: AccountId): integer = 0 {
  on MoneyTransferred {
    if event.data.from == accountId => decrement event.data.amount
    if event.data.to == accountId => increment event.data.amount
  }
  on AccountOpened => set 0
}

projection Reservation (tag accountId: AccountId): State = null {
  on SeatsMarked {
    if event.data.seats == 0 => set Released
    else => set Booked
  }
}

command Transfer(from: AccountId, to: AccountId, amount: integer) {
  require Balance(from) >= amount
    else reject "Not enough"

  emit MoneyTransferred { from, to, amount }
}

command Mark(accountId: AccountId, seats: integer) {
  emit SeatsMarked { accountId, seats }
}

command Open(accountId: AccountId) {
  emit AccountOpened { accountId }
}
`;
  store.clear();
  sandbox.bumpLogRevision();
  const id = sandbox.createDcbModel('Branches');
  sandbox.applyModelSource(id, BRANCHES);
  const model = () => projectState()[id];
  sandbox.setActiveModelId(id);
  const page = (name, tab = 'definition') => {
    const main = sandbox.document.createElement('div');
    sandbox.state.view = 'projections';
    sandbox.state.projDraft = { name, body: projectionDraftFrom(model()['projection-definitions'][name]) };
    sandbox.state.projTab = tab;
    sandbox.renderProjections(model(), main);
    return textOf(main);
  };

  check('the projection page edits a branched handler in place, each arm, and loses nothing', () => {
    eq(sandbox.modelAdvisories(model()), [], 'advisory-clean');
    for (const name of ['Balance', 'Reservation']) {
      const text = page(name);
      eq(['if', '+ else if', '+ separate if', '⇒'].every((word) => text.includes(word)), true, text.slice(0, 600));
      eq(text.includes('Edit in code'), false, name + ': edited here');
      eq(cleanProjectionBody(sandbox.state.projDraft.body).handlers, model()['projection-definitions'][name].handlers,
        name + ': painting it changed nothing');
    }
    eq(sandbox.state.projDraft.body.handlers[0].chains.length, 1, 'one chain');
    sandbox.state.projDraft = null;
  });

  check('a handler is made conditional, joined, given an else and a second if, all on the page', () => {
    const paintDraft = () => {
      const main = sandbox.document.createElement('div');
      sandbox.renderProjections(model(), main);
      return main;
    };
    const original = sandbox.deepClone(model()['projection-definitions'].Reservation);
    page('Reservation');
    const draft = sandbox.state.projDraft.body;
    // Start over from a plain handler: the arm's operation is the row's.
    draft.handlers = [sandbox.draftFromOperand({ event: 'SeatsMarked', operation: 'set' }, 'value', { enumMember: 'Booked' })];
    findAll(paintDraft(), (n) => n.tag === 'button' && textOf(n) === '+ if')[0].onclick();
    const handler = draft.handlers[0];
    eq(handler.chains[0].arms[0].comparisons[0], { left: JSON.stringify({ eventProperty: 'accountId' }), negate: false,
      right: JSON.stringify({ parameterName: 'accountId' }) }, 'proposed: the field of the tag\'s type, against the tag');
    // Compare seats with 0 instead, and not equal.
    Object.assign(handler.chains[0].arms[0].comparisons[0], { left: JSON.stringify({ eventProperty: 'seats' }), right: ' literal', rightText: '0', negate: true });
    findAll(paintDraft(), (n) => n.tag === 'button' && textOf(n) === '+ and')[0].onclick();
    eq(handler.chains[0].arms[0].joiner, 'all', 'joined by and');
    findAll(paintDraft(), (n) => n.tag === 'button' && textOf(n) === '+ else')[0].onclick();
    handler.chains[0].otherwise.value = JSON.stringify({ enumMember: 'Released' });
    const stored = cleanProjectionBody(draft).handlers[0];
    eq(stored, { event: 'SeatsMarked', steps: [{
      branches: [{ condition: { all: [
        { leftHandSide: { eventProperty: 'seats' }, predicate: 'equals', rightHandSide: 0, negate: true },
        { leftHandSide: { eventProperty: 'accountId' }, predicate: 'equals', rightHandSide: { parameterName: 'accountId' } },
      ] }, operation: 'set', value: { enumMember: 'Booked' } }],
      otherwise: { operation: 'set', value: { enumMember: 'Released' } },
    }] }, 'the handler as built');
    findAll(paintDraft(), (n) => n.tag === 'button' && textOf(n) === '+ separate if')[0].onclick();
    eq(cleanProjectionBody(draft).handlers[0].steps.length, 2, 'a second if, a chain of its own');
    sandbox.updateDefinition('projection-definition', id, 'Reservation', cleanProjectionBody(draft));
    const text = sandbox.modelToSource(model());
    eq(text.includes('if event.data.seats != 0 and event.data.accountId == accountId => set Booked\n    else => set Released\n    if event.data.accountId == accountId => set Booked'),
      true, text.slice(text.indexOf('projection Reservation'), text.indexOf('projection Reservation') + 400));
    eq(sandbox.parseModelSource(text).diagnostics, [], 'and it parses back');
    eq(projectionDraftFrom(model()['projection-definitions'].Reservation).handlers[0].chains.length, 2, 'reopened as chains');
    // Removing every arm takes the handler back to one operation.
    const again = projectionDraftFrom(model()['projection-definitions'].Reservation);
    sandbox.state.projDraft = { name: 'Reservation', body: again };
    for (let k = 0; k < 2; k++) findAll(paintDraft(), (n) => n.tag === 'button' && n.attributes.title === 'Remove this if')[0].onclick();
    eq(cleanProjectionBody(again).handlers, [{ event: 'SeatsMarked', operation: 'set', value: { enumMember: 'Booked' } }], 'plain again');
    sandbox.updateDefinition('projection-definition', id, 'Reservation', original);
    sandbox.state.projDraft = null;
  });

  check('a handler arm brackets a comparison with one joined the other way, and opens again whole', () => {
    const paintDraft = () => {
      const main = sandbox.document.createElement('div');
      sandbox.renderProjections(model(), main);
      return main;
    };
    const buttonOf = (label, nth = 0) => findAll(paintDraft(), (n) => n.tag === 'button' && textOf(n) === label)[nth];
    const original = sandbox.deepClone(model()['projection-definitions'].Reservation);
    page('Reservation');
    const draft = sandbox.state.projDraft.body;
    const arm = draft.handlers[0].chains[0].arms[0];
    buttonOf('+ and').onclick();
    buttonOf('+ (… or …)', 1).onclick();
    eq(arm.comparisons.length === 2 && Array.isArray(arm.comparisons[1].comparisons), true, 'the second bracketed');
    Object.assign(arm.comparisons[1].comparisons[1], { left: JSON.stringify({ eventProperty: 'seats' }), right: ' literal', rightText: '5', negate: false });
    const seats = (n) => ({ leftHandSide: { eventProperty: 'seats' }, predicate: 'equals', rightHandSide: n });
    const account = { leftHandSide: { eventProperty: 'accountId' }, predicate: 'equals', rightHandSide: { parameterName: 'accountId' } };
    const stored = cleanProjectionBody(draft).handlers[0];
    eq(stored.steps[0].branches[0].condition, { all: [seats(0), { any: [account, seats(5)] }] }, 'stored as a group in the and');
    eq(textOf(paintDraft()).includes('Edit in code'), false, 'edited on the page');
    sandbox.updateDefinition('projection-definition', id, 'Reservation', cleanProjectionBody(draft));
    const text = sandbox.modelToSource(model());
    eq(text.includes('if event.data.seats == 0 and (event.data.accountId == accountId or event.data.seats == 5) => set Released'), true,
      text.slice(text.indexOf('projection Reservation'), text.indexOf('projection Reservation') + 300));
    eq(sandbox.parseModelSource(text).diagnostics, [], 'and it parses back');
    const again = projectionDraftFrom(model()['projection-definitions'].Reservation);
    eq(!!again.handlers[0].chains, true, 'opens as chains again');
    eq(cleanProjectionBody(again).handlers, model()['projection-definitions'].Reservation.handlers, 'no loss');
    // Removing a comparison of the group leaves its other one in its place.
    sandbox.state.projDraft = { name: 'Reservation', body: again };
    findAll(paintDraft(), (n) => n.tag === 'button' && n.attributes.title === 'Remove this comparison')[1].onclick();
    eq(cleanProjectionBody(again).handlers[0].steps[0].branches[0].condition, { all: [seats(0), seats(5)] }, 'the group of one is its comparison');
    sandbox.updateDefinition('projection-definition', id, 'Reservation', original);
    sandbox.state.projDraft = null;
  });

  check('a handler comparing by order stays as stored, and its row says why it is not edited', () => {
    const original = sandbox.deepClone(model()['projection-definitions'].Reservation);
    const ordered = sandbox.deepClone(original);
    ordered.handlers[0].steps[0].branches[0].condition = { leftHandSide: { eventProperty: 'seats' }, predicate: 'lessThan', rightHandSide: 1 };
    sandbox.updateDefinition('projection-definition', id, 'Reservation', ordered);
    eq(sandbox.modelAdvisories(model()).some((a) => /== or !=/.test(a.message)), true, 'an advisory, not a refusal');
    const text = page('Reservation');
    eq(text.includes('ordering in handler conditions is not part of the notation') && !text.includes('Edit in code'), true, text.slice(0, 600));
    eq(cleanProjectionBody(sandbox.state.projDraft.body).handlers, ordered.handlers, 'kept as stored');
    eq(sandbox.parseModelSource('model "M"\n\ntag type A = string\nevent E { tag a: A, n: integer }\nprojection P (tag a: A): integer = 0 {\n  on E {\n    if event.data.n < 1 => set 1\n  }\n}\n')
      .diagnostics.some((d) => /== or !=/.test(d.message)), true, 'the notation refuses it');
    sandbox.updateDefinition('projection-definition', id, 'Reservation', original);
    sandbox.state.projDraft = null;
  });

  check('an unrelated edit on the page keeps the branches as they were', () => {
    const before = model()['projection-definitions'].Balance.handlers;
    const draft = projectionDraftFrom(model()['projection-definitions'].Balance);
    draft.initialValue = 100;
    draft.handlers.find((handler) => handler.event === 'AccountOpened').value = '5';
    draft.handlers.find((handler) => handler.event === 'AccountOpened').valueText = '5';
    sandbox.updateDefinition('projection-definition', id, 'Balance', cleanProjectionBody(draft));
    const after = model()['projection-definitions'].Balance;
    eq([after.initialValue, after.handlers[0]], [100, before[0]], 'the branched handler untouched');
    eq(after.handlers.length, 2, 'nothing dropped');
  });

  check('the Lifecycle tab draws each arm as an arrow under its condition', () => {
    const machine = sandbox.lifecycleMachine(model(), 'Reservation');
    eq(machine.transitions.map((t) => [t.event, t.guard, t.target]),
      [['SeatsMarked', 'if event.data.seats == 0', 'Released'], ['SeatsMarked', 'else', 'Booked']], 'one arrow per arm');
    const moves = sandbox.lifecycleMovements(model(), 'Balance');
    eq(moves.handlers.map((h) => [h.event, h.guard, h.operation]), [
      ['MoneyTransferred', 'if event.data.from == accountId', 'decrement'],
      ['MoneyTransferred', 'if event.data.to == accountId', 'increment'],
      ['AccountOpened', '', 'set'],
    ], 'one movement per arm');
    eq(page('Reservation', 'lifecycle').includes('if event.data.seats == 0'), true, 'drawn with its condition');
    eq(page('Balance', 'lifecycle').includes('if event.data.to == accountId'), true, 'listed with its condition');
    sandbox.state.projDraft = null;
    sandbox.state.projTab = 'definition';
  });

  check('the command page says what each arm of a handler does, and every view paints', () => {
    sandbox.state.slice = 'Transfer';
    const slice = sandbox.sliceOf(model(), 'Transfer');
    const changes = textOf(sandbox.stepChanges(model(), slice));
    eq(changes.includes('if event.data.from == accountId') && changes.includes('decrement'), true, changes);
    eq(changes.includes('Edit in code'), false, 'edited on its projection, behind the pencil');
    for (const fn of ['renderEvents', 'renderOverview', 'renderCoupling', 'renderRuleMap', 'renderEventModel', 'renderMetro']) {
      sandbox[fn](model(), sandbox.document.createElement('div'));
    }
    eq(sandbox.modelToSource(model()).includes('on MoneyTransferred {'), true, 'the code view prints it');
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// Open reads, collection functions and record values (11.0): every
// page shows them as written, read-only with the way to the code
// view, and an edit on the page never drops one.
// ---------------------------------------------------------------
{
  const SEATS = `model "Seats"

tag type CourseId = string
tag type ReservationId = string
tag type CustomerId = string
type Seats = integer
record Address { street: string, city: string }

event SeatsWereReserved { tag courseId: CourseId, tag reservationId: ReservationId, numberOfSeatsReserved: Seats }
event SeatReservationWasCancelled { tag courseId: CourseId, tag reservationId: ReservationId }
event CustomerMoved { tag customerId: CustomerId, address: Address }
event CustomerRelocated { tag customerId: CustomerId, street: string, city: string }
event ParcelSent { tag customerId: CustomerId, city: string }

projection ReservationSeats (tag courseId: CourseId, tag reservationId: ReservationId): Seats = 0 {
  on SeatsWereReserved => set event.data.numberOfSeatsReserved
  on SeatReservationWasCancelled => set 0
}

derived projection CourseSeatsReserved (tag courseId: CourseId): integer {
  sum(ReservationSeats(courseId, *))
}

projection CustomerAddress (tag customerId: CustomerId): Address = null {
  on CustomerMoved => set event.data.address
  on CustomerRelocated => set { street: event.data.street, city: event.data.city }
}

command ReserveSeats(courseId: CourseId, reservationId: ReservationId, seats: Seats) {
  require count(ReservationSeats(courseId, *) where value > 2) < 3
    else reject "Too many big reservations"
  require seats > 0
    else reject "No seats"

  emit SeatsWereReserved { courseId, reservationId, numberOfSeatsReserved: seats }
}

command SendParcel(customerId: CustomerId, city: string) {
  alias address = CustomerAddress(customerId)

  require address.city == city
    else reject "Wrong city"

  emit ParcelSent { customerId, city: address.city }
}

command Cancel(courseId: CourseId, reservationId: ReservationId) {
  emit SeatReservationWasCancelled { courseId, reservationId }
}

command Move(customerId: CustomerId, address: Address) {
  emit CustomerMoved { customerId, address }
}

command Relocate(customerId: CustomerId, street: string, city: string) {
  emit CustomerRelocated { customerId, street, city }
}
`;
  store.clear();
  sandbox.bumpLogRevision();
  const id = sandbox.createDcbModel('Seats');
  sandbox.applyModelSource(id, SEATS);
  const model = () => projectState()[id];
  sandbox.setActiveModelId(id);
  const page = (name, tab = 'definition') => {
    const main = sandbox.document.createElement('div');
    sandbox.state.view = 'projections';
    sandbox.state.projDraft = { name, body: projectionDraftFrom(model()['projection-definitions'][name]) };
    sandbox.state.projTab = tab;
    sandbox.renderProjections(model(), main);
    return textOf(main);
  };

  check('the projection pages show a collection function and a record set whole, with the way to edit them', () => {
    eq(sandbox.modelAdvisories(model()), [], 'advisory-clean');
    const derived = page('CourseSeatsReserved');
    eq(derived.includes('sum(ReservationSeats(courseId, *))'), true, derived.slice(0, 400));
    eq(derived.includes('Edit in code'), false, 'edited through the collection\'s questions');
    const address = page('CustomerAddress');
    eq(address.includes('a record from the event…') && address.includes('street:') && !address.includes('Edit in code'), true,
      'a record built from the event\'s fields, field by field: ' + address.slice(0, 600));
    eq(cleanProjectionBody(sandbox.state.projDraft.body).handlers, model()['projection-definitions'].CustomerAddress.handlers,
      'painting it changed nothing');
    eq(page('CustomerAddress', 'lifecycle').length > 0, true, 'the Lifecycle tab paints');
    eq(page('ReservationSeats', 'lifecycle').length > 0, true, 'and for the projection an open read collects');
    sandbox.state.projDraft = null;
    sandbox.state.projTab = 'definition';
  });

  check('a handler sets a record built from the event, field by field, and a record\'s field one hop in', () => {
    const stored = model()['projection-definitions'].CustomerAddress.handlers.find((h) => sandbox.operandSource(h.value) === 'record');
    const draft = projectionDraftFrom(model()['projection-definitions'].CustomerAddress);
    const row = draft.handlers.find((h) => h.event === stored.event);
    eq(row.value, ' record', 'opens as a record from the event');
    eq(sandbox.draftOperand(row, 'value'), stored.value, 'no loss');
    row.valueRecord.city = JSON.stringify({ eventProperty: 'street' });
    eq(cleanProjectionBody(draft).handlers.find((h) => h.event === stored.event).value.record.city, { eventProperty: 'street' }, 'a field re-picked');
    const moved = model()['event-definitions'].CustomerMoved;
    const rows = sandbox.handlerValueChoices(model(), { valueType: 'string', isList: false }, moved, 'set').map(([v]) => v);
    eq(rows.includes(JSON.stringify({ eventProperty: 'address', property: 'city' })), true, 'event.data.address.city offered: ' + rows);
  });

  check('an unrelated edit on the projection page keeps a record set whole and a collection function', () => {
    const before = model()['projection-definitions'].CustomerAddress.handlers;
    const draft = projectionDraftFrom(model()['projection-definitions'].CustomerAddress);
    draft.handlers = draft.handlers.filter((h) => h.event !== 'CustomerMoved');
    sandbox.updateDefinition('projection-definition', id, 'CustomerAddress', cleanProjectionBody(draft));
    eq(model()['projection-definitions'].CustomerAddress.handlers, [before[1]], 'the record kept whole');
    const derived = model()['projection-definitions'].CourseSeatsReserved;
    const kept = projectionDraftFrom(derived);
    sandbox.updateDefinition('projection-definition', id, 'CourseSeatsReserved', cleanProjectionBody(kept));
    eq(model()['projection-definitions'].CourseSeatsReserved, derived, 'the collection kept, and what it holds');
    sandbox.addDefinition('projection-definition', id, 'CustomerCity', {
      tags: [{ name: 'customerId', tagType: 'CustomerId' }], valueType: 'string', isList: false,
      derived: { leftHandSide: { projection: 'CustomerAddress', tags: { customerId: { parameterName: 'customerId' } }, field: 'city' } },
    });
    const city = model()['projection-definitions'].CustomerCity;
    sandbox.updateDefinition('projection-definition', id, 'CustomerCity', cleanProjectionBody(projectionDraftFrom(city)));
    eq(model()['projection-definitions'].CustomerCity, city, 'a field kept');
    sandbox.applyModelSource(id, SEATS);
  });

  // A derived projection holding a collection (11.0) is edited by the
  // collection's questions in a card under its side, set whole – the
  // emission field's treatment – and goes through the same command.
  check('a derived projection holds, computes with and compares a collection built on its page', () => {
    const paint = () => {
      const main = sandbox.document.createElement('div');
      sandbox.renderProjections(model(), main);
      return main;
    };
    const open = (name) => {
      sandbox.state.view = 'projections';
      sandbox.state.projDraft = { name, body: projectionDraftFrom(model()['projection-definitions'][name]) };
      sandbox.state.projTab = 'definition';
      return paint();
    };
    const buttons = (label) => findAll(paint(), (n) => n.tag === 'button' && textOf(n) === label);
    const withOption = (value) => findAll(paint(), (n) => n.tag === 'select'
      && findAll(n, (o) => o.tag === 'option').some((o) => o.value === value));
    const choose = (value, at = 0) => withOption(value).slice(at)[0].onchange({ target: { value } });
    const save = () => sandbox.autoSaveProjectionDraft();
    const stored = () => model()['projection-definitions'].CourseSeatsReserved;
    const roundTrip = () => {
      const text = sandbox.modelToSource(model());
      const parsed = sandbox.parseModelSource(text);
      eq(parsed.diagnostics, [], 'parses back: ' + text.slice(text.indexOf('derived projection'), text.indexOf('derived projection') + 200));
      eq(parsed.collections['projection-definition'].CourseSeatsReserved, stored(), 'identical');
      eq(sandbox.modelAdvisories(model()), [], 'advisory-clean');
      return text;
    };
    // Opened again and set: no loss.
    const before = stored();
    open('CourseSeatsReserved');
    buttons('Edit')[0].onclick();
    eq([sandbox.state.projDraft.body.derivedBuild.side, sandbox.state.projDraft.body.derivedBuild.collect.fn], ['leftHandSide', 'sum'], 'opens as its questions');
    buttons('Set')[0].onclick();
    save();
    eq(stored(), before, 'no loss');
    // Held as it is: an average where a value is over 2, offered once a
    // type holds a number, and retyped one.
    buttons('Edit')[0].onclick();
    eq(withOption('average').length, 0, 'no type holds an average yet');
    buttons('Cancel')[0].onclick();
    sandbox.addDefinition('custom-type-definition', id, 'Ratio', { schema: { type: 'number' } });
    open('CourseSeatsReserved');
    buttons('Edit')[0].onclick();
    choose('average');
    buttons('+ where')[0].onclick();
    const where = sandbox.state.projDraft.body.derivedBuild.collect.where[0];
    choose('greaterThan');
    Object.assign(where, { right: ' literal', rightText: '2' });
    buttons('Set')[0].onclick();
    save();
    eq(stored().valueType, 'Ratio', 'an average is a number');
    eq(stored().derived, { leftHandSide: { collect: 'average', read: { projection: 'ReservationSeats',
      tags: { courseId: { parameterName: 'courseId' }, reservationId: { open: true } } },
    where: { leftHandSide: { instanceValue: true }, predicate: 'greaterThan', rightHandSide: 2 } } }, 'stored');
    let text = roundTrip();
    eq(text.includes('average(ReservationSeats(courseId, *) where value > 2)'), true, 'printed');
    // Compared: `any(…) == true`, a collection on the left of a comparison.
    open('CourseSeatsReserved');
    choose('p:equals');
    buttons('Edit')[0].onclick();
    choose('any');
    buttons('Set')[0].onclick();
    findAll(paint(), (n) => n.tag === 'select' && findAll(n, (o) => o.tag === 'option').some((o) => o.value === ' literal')).slice(-1)[0]
      .onchange({ target: { value: ' literal' } });
    sandbox.state.projDraft.body.derived.rightHandSide = true;
    save();
    eq([stored().valueType, stored().derived.predicate, stored().derived.leftHandSide.collect, stored().derived.rightHandSide],
      ['boolean', 'equals', 'any', true], 'a comparison of a collection');
    roundTrip();
    // Computed: a sum on the right of a subtraction, built afresh.
    open('CourseSeatsReserved');
    choose('o:subtract');
    sandbox.state.projDraft.body.derived.leftHandSide = 100;
    const right = withOption(' collect').slice(-1)[0];
    right.onchange({ target: { value: ' collect' } });
    eq(sandbox.state.projDraft.body.derivedBuild.side, 'rightHandSide', 'the right side built');
    eq(withOption('any').length, 0, 'only what computes is offered');
    choose('ReservationSeats', -1);
    buttons('Set')[0].onclick();
    save();
    eq(stored().derived, { leftHandSide: 100, operator: 'subtract', rightHandSide: { collect: 'count',
      read: { projection: 'ReservationSeats', tags: { courseId: { parameterName: 'courseId' }, reservationId: { open: true } } } } }, 'stored');
    text = roundTrip();
    eq(text.includes('100 - count(ReservationSeats(courseId, *))'), true, 'printed');
    eq(textOf(open('CourseSeatsReserved')).includes('Edit in code'), false, 'and edited on its page');
    // Unfinished, Set says so and nothing is written.
    const kept = stored();
    buttons('Edit')[0].onclick();
    sandbox.state.projDraft.body.derivedBuild.collect.projection = '';
    buttons('Set')[0].onclick();
    save();
    eq(stored(), kept, 'nothing written');
    sandbox.state.projDraft = null;
    sandbox.applyModelSource(id, SEATS);
  });

  // A where comparing the other way round has a spelling the questions
  // do not write: it stays as the code view prints it.
  check('a derived projection whose collection the questions do not ask stays with the way to the code view', () => {
    sandbox.addDefinition('projection-definition', id, 'Odd', {
      tags: [{ name: 'courseId', tagType: 'CourseId' }], valueType: 'integer', isList: false,
      derived: { leftHandSide: { collect: 'count', read: { projection: 'ReservationSeats', tags: { courseId: { parameterName: 'courseId' }, reservationId: { open: true } } },
        where: { leftHandSide: 3, predicate: 'lessThan', rightHandSide: { instanceValue: true } } } },
    });
    eq(page('Odd').includes('Edit in code'), true, 'with the way to the code view');
    sandbox.state.projDraft = null;
    sandbox.applyModelSource(id, SEATS);
  });

  check('the command page edits a collection function and a field, and every view paints', () => {
    sandbox.state.slice = 'ReserveSeats';
    const slice = sandbox.sliceOf(model(), 'ReserveSeats');
    const decision = textOf(sandbox.stepDecision(model(), slice));
    eq(decision.includes('count(ReservationSeats(courseId, *) where value > 2)'), true, decision.slice(0, 600));
    eq(decision.includes('Edit in code'), false, 'edited through the rule\'s questions');
    const parcel = textOf(sandbox.stepDecision(model(), sandbox.sliceOf(model(), 'SendParcel')));
    eq(parcel.includes('address · city'), true, parcel.slice(0, 600));
    sandbox.state.slice = 'SendParcel';
    sandbox.state.openEvent = 'ParcelSent';
    const emitsTree = sandbox.stepEmits(model(), sandbox.sliceOf(model(), 'SendParcel'));
    const emits = textOf(emitsTree);
    eq(!emits.includes('Edit in code') && findAll(emitsTree, (n) => n.tag === 'option'
      && n.value === JSON.stringify({ alias: 'address', field: 'city' })).length > 0, true,
      'a record\'s field is a value the picker offers: ' + emits.slice(0, 600));
    sandbox.state.openEvent = null;
    sandbox.state.slice = 'ReserveSeats';
    for (const fn of ['renderEvents', 'renderOverview', 'renderCoupling', 'renderRuleMap', 'renderEventModel', 'renderMetro']) {
      sandbox[fn](model(), sandbox.document.createElement('div'));
    }
    const map = (() => { const main = sandbox.document.createElement('div'); sandbox.renderRuleMap(model(), main); return textOf(main); })();
    eq(map.includes('ReservationSeats'), true, 'the rule map names the projection an open read reads');
  });

  check('the sandbox runs a command reading an open read, and every tab paints it', () => {
    const session = sandbox.session;
    session.reset();
    sandbox.sessionRun(model(), 'ReserveSeats', { courseId: 'c1', reservationId: 'r1', seats: 3 });
    sandbox.sessionRun(model(), 'ReserveSeats', { courseId: 'c1', reservationId: 'r2', seats: 4 });
    eq(session.log.length, 2, 'both reserved');
    const replay = sandbox.stepReplay(model(), session.stepAt(session.position()));
    eq(replay.outcome.outcome, 'published', 'decided through the store');
    const read = Object.values(replay.outcome.reads).find((r) => r.open);
    eq([read && read.projection, read && read.value], ['ReservationSeats', [3]], 'the open read, reported with what it collected');
    eq(Object.keys(replay.outcome.reads).includes('ReservationSeats(CourseId("c1"), *)'), true, Object.keys(replay.outcome.reads).join(', '));
    for (const tab of ['watched', 'decision', 'store']) {
      sandbox.state.sandboxTab = tab;
      eq(textOf(sandbox.sandboxPanel(model())).length > 0, true, `the ${tab} tab paints`);
    }
    sandbox.state.sandboxTab = 'watched';
    session.reset();
  });

  check('editing the rules on the command page keeps a collection function', () => {
    sandbox.state.slice = 'ReserveSeats';
    const before = model()['command-definitions'].ReserveSeats.steps[0];
    sandbox.patch('command-definition', 'ReserveSeats', (b) => { b.conditions.splice(1, 1); });
    const steps = model()['command-definitions'].ReserveSeats.steps;
    eq(steps[0], before, 'the collection rule unchanged');
    eq(steps.filter((step) => sandbox.stepKind(step) === 'rule').length, 1, 'the other rule gone');
    sandbox.applyModelSource(id, SEATS);
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// Time (11.0): the type pickers offer datetime and duration, a payload
// field refuses a datetime without its offset, and every page shows a
// duration and arithmetic as written, read-only, keeping them through
// an edit.
// ---------------------------------------------------------------
{
  const TIME = `model "Time"

tag type CourseId = string
tag type ReservationId = string
record ReservationInfo { seats: integer, expiresAt: datetime }

event CourseDefined { tag courseId: CourseId, capacity: integer }
event SeatsWereReserved { tag courseId: CourseId, tag reservationId: ReservationId, seats: integer, expiresAt: datetime }
event HoldChanged { tag courseId: CourseId, hold: duration }

projection CourseCapacity (tag courseId: CourseId): integer = 0 {
  on CourseDefined => set event.data.capacity
}

projection Reservation (tag courseId: CourseId, tag reservationId: ReservationId): ReservationInfo = null {
  on SeatsWereReserved => set { seats: event.data.seats, expiresAt: event.data.expiresAt }
}

projection LastExpiry (tag courseId: CourseId): datetime = null {
  on SeatsWereReserved => set event.data.expiresAt
}

derived projection GraceEnds (tag courseId: CourseId): datetime {
  LastExpiry(courseId) + 1h
}

command ReserveSeats(courseId: CourseId, reservationId: ReservationId, seats: integer, now: datetime) {
  require CourseCapacity(courseId) - sum(Reservation(courseId, *).seats where value.expiresAt > now) >= seats
    else reject "Not enough seats"
  require seats > 0
    else reject "No seats"

  emit SeatsWereReserved { courseId, reservationId, seats, expiresAt: now + 15m }
}

command ChangeHold(courseId: CourseId, hold: duration) {
  require hold <= 1h
    else reject "Too long"

  emit HoldChanged { courseId, hold }
}
`;
  store.clear();
  sandbox.bumpLogRevision();
  const id = sandbox.createDcbModel('Time');
  sandbox.applyModelSource(id, TIME);
  const model = () => projectState()[id];
  sandbox.setActiveModelId(id);

  check('the type pickers offer datetime and duration among the built-ins', () => {
    eq(advisedOtherwise(model()), [], 'advisory-clean');
    const rows = sandbox.typeOptions(model());
    for (const type of ['datetime', 'duration']) {
      const row = rows.find((r) => r[0] === type);
      eq(!!row && row[3] && row[3].section, 'Built-in', type);
    }
  });

  check('a payload field takes a datetime with its offset and a duration in ISO 8601, and nothing else', () => {
    eq(sandbox.literalOfType(model(), 'datetime', ' 2026-01-01T10:00:00+02:00 '), '2026-01-01T10:00:00+02:00', 'with an offset');
    eq(sandbox.literalOfType(model(), 'datetime', '2026-01-01T10:00:00'), undefined, 'without one');
    eq(sandbox.literalOfType(model(), 'duration', 'PT15M'), 'PT15M', 'a duration');
    eq(sandbox.literalOfType(model(), 'duration', '15m'), undefined, 'the notation\'s spelling is no stored value');
  });

  check('the pages show a duration and arithmetic as written, and edit them', () => {
    sandbox.state.slice = 'ReserveSeats';
    const slice = sandbox.sliceOf(model(), 'ReserveSeats');
    const decision = textOf(sandbox.stepDecision(model(), slice));
    eq(decision.includes('- sum(Reservation(courseId, *).seats where value.expiresAt > now)'), true, decision.slice(0, 600));
    eq(decision.includes('Edit in code'), false, 'a sum holding a collection, edited on the page');
    sandbox.state.openEvent = 'SeatsWereReserved';
    const emits = textOf(sandbox.stepEmits(model(), slice));
    eq(emits.includes('now + 15m') && emits.includes('Edit') && !emits.includes('Edit in code'), true, 'the arithmetic, edited beside the field: ' + emits.slice(0, 600));
    sandbox.state.openEvent = null;
    sandbox.state.slice = 'ChangeHold';
    const hold = textOf(sandbox.stepDecision(model(), sandbox.sliceOf(model(), 'ChangeHold')));
    eq(hold.includes('1h'), true, hold.slice(0, 400));
    const main = sandbox.document.createElement('div');
    sandbox.state.view = 'projections';
    sandbox.state.projDraft = { name: 'GraceEnds', body: projectionDraftFrom(model()['projection-definitions'].GraceEnds) };
    sandbox.state.projTab = 'definition';
    sandbox.renderProjections(model(), main);
    eq(textOf(main).includes('1h'), true, textOf(main).slice(0, 400));
    sandbox.state.projDraft = null;
    sandbox.state.slice = 'ReserveSeats';
    for (const fn of ['renderEvents', 'renderOverview', 'renderCoupling', 'renderRuleMap', 'renderEventModel', 'renderMetro']) {
      sandbox[fn](model(), sandbox.document.createElement('div'));
    }
  });

  check('a collection function is written through the rule’s questions, where and all, and opens again whole', () => {
    sandbox.closeForms();
    sandbox.state.slice = 'ReserveSeats';
    sandbox.state.adder = 'rule';
    const paint = () => sandbox.stepDecision(model(), sandbox.sliceOf(model(), 'ReserveSeats'));
    const selects = () => findAll(paint(), (n) => n.tag === 'select');
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '' };
    const targets = findAll(selects()[0], (n) => n.tag === 'option').map((n) => n.value);
    eq(targets.includes('collect:sum') && targets.includes('collect:count') && !targets.includes('collect:list'), true, targets.join());
    selects()[0].onchange({ target: { value: 'collect:sum' } });
    const collect = sandbox.state.ruleDraft.leftCollect;
    const projectionPicker = selects().find((n) => findAll(n, (o) => o.tag === 'option').some((o) => o.value === 'Reservation'));
    projectionPicker.onchange({ target: { value: 'Reservation' } });
    paint();
    eq(collect.tags, { courseId: JSON.stringify({ parameterName: 'courseId' }), reservationId: '*' }, 'the course bound, every reservation');
    eq(collect.field, 'seats', 'a sum over a record sums one of its fields');
    findAll(paint(), (n) => n.tag === 'button' && textOf(n) === '+ where')[0].onclick();
    Object.assign(collect.where[0], { left: JSON.stringify({ instanceValue: true, field: 'expiresAt' }), predicate: 'greaterThan',
      right: JSON.stringify({ parameterName: 'now' }) });
    eq(/What must be true of it\?/.test(textOf(paint())), true, 'complete: on to the test');
    Object.assign(sandbox.state.ruleDraft, { predicate: 'lessThan', right: ' literal', rightText: '20', rejection: 'Too many held' });
    findAll(paint(), (n) => n.tag === 'button' && textOf(n) === 'Add rule')[0].onclick();
    const steps = model()['command-definitions'].ReserveSeats.steps;
    const rule = steps.filter((s) => sandbox.stepKind(s) === 'rule').pop();
    eq(rule.condition, {
      leftHandSide: { collect: 'sum', read: { projection: 'Reservation', tags: { courseId: { parameterName: 'courseId' }, reservationId: { open: true } }, field: 'seats' },
        where: { leftHandSide: { instanceValue: true, field: 'expiresAt' }, predicate: 'greaterThan', rightHandSide: { parameterName: 'now' } } },
      predicate: 'lessThan', rightHandSide: 20,
    }, 'stored as the code view reads it');
    const text = sandbox.modelToSource(model());
    eq(text.includes('require sum(Reservation(courseId, *).seats where value.expiresAt > now) < 20'), true, text.slice(text.indexOf('command ReserveSeats'), text.indexOf('command ReserveSeats') + 500));
    // Opened again: the collection's questions, answered.
    const draft = sandbox.draftFromCondition(rule.condition);
    eq(draft.left, ' collect', 'opens as a collection');
    eq(sandbox.collectionFromDraft(draft.leftCollect), rule.condition.leftHandSide, 'no loss');
    sandbox.applyModelSource(id, TIME);
  });

  check('a where brackets a comparison with one joined the other way, and opens again whole', () => {
    sandbox.closeForms();
    sandbox.state.slice = 'ReserveSeats';
    sandbox.state.adder = 'rule';
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '' };
    const paint = () => sandbox.stepDecision(model(), sandbox.sliceOf(model(), 'ReserveSeats'));
    const selects = () => findAll(paint(), (n) => n.tag === 'select');
    const wizard = () => findAll(paint(), (n) => /rule-wizard/.test(n.className || ''))[0];
    const buttonOf = (label, nth = 0) => findAll(wizard(), (n) => n.tag === 'button' && textOf(n) === label)[nth];
    selects()[0].onchange({ target: { value: 'collect:count' } });
    const collect = sandbox.state.ruleDraft.leftCollect;
    selects().find((n) => findAll(n, (o) => o.tag === 'option').some((o) => o.value === 'Reservation')).onchange({ target: { value: 'Reservation' } });
    buttonOf('+ where').onclick();
    Object.assign(collect.where[0], { left: JSON.stringify({ instanceValue: true, field: 'expiresAt' }), predicate: 'greaterThan', right: JSON.stringify({ parameterName: 'now' }) });
    buttonOf('+ and').onclick();
    Object.assign(collect.where[1], { left: JSON.stringify({ instanceValue: true, field: 'seats' }), predicate: 'greaterThan', right: ' literal', rightText: '2' });
    buttonOf('+ (… or …)', 1).onclick();
    Object.assign(collect.where[1].where[1], { left: JSON.stringify({ instanceValue: true, field: 'seats' }), predicate: 'lessThan', right: ' literal', rightText: '1' });
    Object.assign(sandbox.state.ruleDraft, { predicate: 'lessThan', right: ' literal', rightText: '3', rejection: 'Too many' });
    buttonOf('Add rule').onclick();
    const rule = model()['command-definitions'].ReserveSeats.steps.filter((s) => sandbox.stepKind(s) === 'rule').pop();
    const field = (name, predicate, right) => ({ leftHandSide: { instanceValue: true, field: name }, predicate, rightHandSide: right });
    eq(rule.condition.leftHandSide.where, { all: [field('expiresAt', 'greaterThan', { parameterName: 'now' }),
      { any: [field('seats', 'greaterThan', 2), field('seats', 'lessThan', 1)] }] }, 'a group in the where');
    const text = sandbox.modelToSource(model());
    eq(text.includes('require count(Reservation(courseId, *) where value.expiresAt > now and (value.seats > 2 or value.seats < 1)) < 3'), true,
      text.slice(text.indexOf('command ReserveSeats'), text.indexOf('command ReserveSeats') + 600));
    eq(sandbox.parseModelSource(text).diagnostics, [], 'and it parses back');
    const draft = sandbox.draftFromCondition(rule.condition);
    eq(draft.left, ' collect', 'opens as a collection');
    eq(sandbox.collectionFromDraft(draft.leftCollect), rule.condition.leftHandSide, 'no loss');
    sandbox.applyModelSource(id, TIME);
  });

  check('a sum on the left opens with each of its terms, a collection among them, and loses nothing', () => {
    const rule = model()['command-definitions'].ReserveSeats.steps[0];
    const draft = sandbox.draftFromCondition(rule.condition);
    eq(draft.left, ' arith', 'opens as a sum');
    eq(draft.leftArith.right, ' collect', 'its second term a collection');
    eq(sandbox.draftOperand(draft, 'left'), rule.condition.leftHandSide, 'no loss');
    const three = { operator: 'add', leftHandSide: rule.condition.leftHandSide, rightHandSide: { duration: 'PT1H' } };
    eq(sandbox.arithmeticFromDraft(sandbox.arithmeticDraftFrom(three)), three, 'three terms, left to right');
    eq(sandbox.arithmeticDraftFrom(three).more, [{ operator: 'add', value: ' literal', valueText: '1h' }], 'the third in more');
  });

  check('a rule about a sum is written through the questions: a read minus a collection minus a typed value', () => {
    sandbox.closeForms();
    sandbox.state.slice = 'ReserveSeats';
    sandbox.state.adder = 'rule';
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '' };
    const paint = () => sandbox.stepDecision(model(), sandbox.sliceOf(model(), 'ReserveSeats'));
    const wizard = () => findAll(paint(), (n) => /rule-wizard/.test(n.className || ''))[0];
    const selects = () => findAll(wizard(), (n) => n.tag === 'select');
    const buttonOf = (label, nth = 0) => {
      const found = findAll(wizard(), (n) => n.tag === 'button' && textOf(n) === label)[nth];
      if (!found) throw new Error(`no "${label}" in ${textOf(wizard())}`);
      return found;
    };
    const withOption = (value, nth = 0) => selects().filter((n) => findAll(n, (o) => o.tag === 'option').some((o) => o.value === value))[nth];
    selects()[0].onchange({ target: { value: 'projection:CourseCapacity' } });
    buttonOf('+ / − a value').onclick();
    const draft = sandbox.state.ruleDraft;
    eq(draft.left, ' arith', 'the value is the sum\'s first term');
    // Its second term a collection: the sum of the reservations' seats.
    withOption(' collect', 1).onchange({ target: { value: ' collect' } });
    const collect = draft.leftArith.rightCollect;
    eq(collect.fn, 'sum', 'a sum proposed');
    withOption('Reservation').onchange({ target: { value: 'Reservation' } });
    paint();
    eq([collect.tags.reservationId, collect.field], ['*', 'seats'], 'every reservation, its seats');
    buttonOf('+ / − more').onclick();
    Object.assign(draft.leftArith.more[0], { operator: 'subtract', value: ' literal', valueText: '1' });
    draft.leftArith.operator = 'subtract';
    eq(/What must be true of it\?/.test(textOf(wizard())), true, 'complete: on to the test');
    Object.assign(draft, { predicate: 'greaterThanOrEquals', right: JSON.stringify({ parameterName: 'seats' }), rejection: 'Full' });
    buttonOf('Add rule').onclick();
    const added = model()['command-definitions'].ReserveSeats.steps.filter((s) => sandbox.stepKind(s) === 'rule').pop();
    const course = { projection: 'CourseCapacity', tags: { courseId: { parameterName: 'courseId' } } };
    const seats = { collect: 'sum', read: { projection: 'Reservation', tags: { courseId: { parameterName: 'courseId' }, reservationId: { open: true } }, field: 'seats' } };
    eq(added.condition.leftHandSide, { operator: 'subtract', leftHandSide: { operator: 'subtract', leftHandSide: course, rightHandSide: seats }, rightHandSide: 1 },
      'the read in place, then the collection, then the number');
    const text = sandbox.modelToSource(model());
    eq(text.includes('require CourseCapacity(courseId) - sum(Reservation(courseId, *).seats) - 1 >= seats'), true,
      text.slice(text.indexOf('command ReserveSeats'), text.indexOf('command ReserveSeats') + 600));
    eq(sandbox.parseModelSource(text).diagnostics, [], 'and parses back');
    sandbox.applyModelSource(id, TIME);
  });

  check('a rule compares with a collection, and with a sum holding one', () => {
    sandbox.closeForms();
    sandbox.state.slice = 'ReserveSeats';
    const paint = () => sandbox.stepDecision(model(), sandbox.sliceOf(model(), 'ReserveSeats'));
    const wizard = () => findAll(paint(), (n) => /rule-wizard/.test(n.className || ''))[0];
    const selects = () => findAll(wizard(), (n) => n.tag === 'select');
    const withOption = (value, nth = 0) => selects().filter((n) => findAll(n, (o) => o.tag === 'option').some((o) => o.value === value))[nth];
    const add = () => findAll(wizard(), (n) => n.tag === 'button' && textOf(n) === 'Add rule')[0].onclick();
    const course = { projection: 'CourseCapacity', tags: { courseId: { parameterName: 'courseId' } } };
    const seats = { collect: 'sum', read: { projection: 'Reservation', tags: { courseId: { parameterName: 'courseId' }, reservationId: { open: true } }, field: 'seats' } };
    // A collection alone on the right.
    sandbox.state.adder = 'rule';
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '' };
    selects()[0].onchange({ target: { value: 'projection:CourseCapacity' } });
    sandbox.state.ruleDraft.predicate = 'greaterThanOrEquals';
    withOption(' collect').onchange({ target: { value: ' collect' } });
    eq(sandbox.state.ruleDraft.right, ' collect', 'a collection picked on the right');
    withOption('Reservation').onchange({ target: { value: 'Reservation' } });
    sandbox.state.ruleDraft.rejection = 'Overbooked';
    add();
    let added = model()['command-definitions'].ReserveSeats.steps.filter((s) => sandbox.stepKind(s) === 'rule').pop();
    eq(added.condition, { leftHandSide: course, predicate: 'greaterThanOrEquals', rightHandSide: seats }, 'stored');
    eq(sandbox.modelToSource(model()).includes('require CourseCapacity(courseId) >= sum(Reservation(courseId, *).seats)'), true, 'printed');
    eq(textOf(paint()).includes('Edit in code'), false, 'edited on the page');
    // A sum of three on the right, a collection its middle term.
    sandbox.state.adder = 'rule';
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '' };
    selects()[0].onchange({ target: { value: 'projection:CourseCapacity' } });
    sandbox.state.ruleDraft.predicate = 'greaterThanOrEquals';
    withOption(' arith').onchange({ target: { value: ' arith' } });
    paint();
    const arith = sandbox.state.ruleDraft.rightArith;
    arith.left = JSON.stringify({ parameterName: 'seats' });
    // The pickers offering a collection: the right side's, then the sum's two terms.
    withOption(' collect', 2).onchange({ target: { value: ' collect' } });
    withOption('Reservation').onchange({ target: { value: 'Reservation' } });
    findAll(wizard(), (n) => n.tag === 'button' && textOf(n) === '+ / − more')[0].onclick();
    Object.assign(arith.more[0], { value: ' literal', valueText: '2' });
    sandbox.state.ruleDraft.rejection = 'No room';
    add();
    added = model()['command-definitions'].ReserveSeats.steps.filter((s) => sandbox.stepKind(s) === 'rule').pop();
    eq(added.condition.rightHandSide, { operator: 'add', leftHandSide: { operator: 'add', leftHandSide: { parameterName: 'seats' }, rightHandSide: seats }, rightHandSide: 2 }, 'stored');
    const text = sandbox.modelToSource(model());
    eq(text.includes('require CourseCapacity(courseId) >= seats + sum(Reservation(courseId, *).seats) + 2'), true, 'printed');
    eq(sandbox.parseModelSource(text).diagnostics, [], 'and parses back');
    eq(sandbox.draftOperand(sandbox.draftFromCondition(added.condition), 'right'), added.condition.rightHandSide, 'opens again, no loss');
    sandbox.applyModelSource(id, TIME);
  });

  check('a rule compares with a sum or a difference, a duration typed as one', () => {
    sandbox.closeForms();
    sandbox.state.slice = 'ChangeHold';
    const rule = model()['command-definitions'].ChangeHold.steps[0];
    eq(sandbox.draftOperand(sandbox.draftFromCondition(rule.condition), 'right'), { duration: 'PT1H' }, 'a duration opens as its literal and back');
    sandbox.state.slice = 'ReserveSeats';
    sandbox.state.adder = 'rule';
    sandbox.state.ruleDraft = { predicate: 'equals', negate: false, left: '', right: '' };
    const paint = () => sandbox.stepDecision(model(), sandbox.sliceOf(model(), 'ReserveSeats'));
    findAll(paint(), (n) => n.tag === 'select')[0].onchange({ target: { value: 'projection:LastExpiry' } });
    sandbox.state.ruleDraft.predicate = 'lessThan';
    const right = findAll(paint(), (n) => n.tag === 'select').find((n) => findAll(n, (o) => o.tag === 'option').some((o) => o.value === ' arith'));
    eq(!!right, true, 'a datetime is compared with a sum or a difference');
    right.onchange({ target: { value: ' arith' } });
    paint();
    Object.assign(sandbox.state.ruleDraft.rightArith, { left: JSON.stringify({ parameterName: 'now' }), operator: 'add', right: ' literal', rightText: '15m' });
    sandbox.state.ruleDraft.rejection = 'Held too long';
    findAll(paint(), (n) => n.tag === 'button' && textOf(n) === 'Add rule')[0].onclick();
    const added = model()['command-definitions'].ReserveSeats.steps.filter((s) => sandbox.stepKind(s) === 'rule').pop();
    eq(added.condition.rightHandSide, { operator: 'add', leftHandSide: { parameterName: 'now' }, rightHandSide: { duration: 'PT15M' } }, 'stored');
    eq(sandbox.modelToSource(model()).includes('require LastExpiry(courseId) < now + 15m'), true, 'printed');
    eq(sandbox.parseModelSource(sandbox.modelToSource(model())).diagnostics, [], 'and parses back');
    sandbox.applyModelSource(id, TIME);
  });

  check('an emission field is set to a sum, and a stored one opens with its sides', () => {
    sandbox.closeForms();
    sandbox.state.slice = 'ReserveSeats';
    sandbox.state.openEvent = 'SeatsWereReserved';
    const paint = () => sandbox.stepEmits(model(), sandbox.sliceOf(model(), 'ReserveSeats'));
    findAll(paint(), (n) => n.tag === 'button' && textOf(n) === 'Edit')[0].onclick();
    eq(sandbox.state.fieldArith.draft, { left: JSON.stringify({ parameterName: 'now' }), operator: 'add', right: ' literal', rightText: '15m' }, 'now + 15m opened');
    sandbox.state.fieldArith.draft.rightText = '30m';
    findAll(paint(), (n) => n.tag === 'button' && textOf(n) === 'Set')[0].onclick();
    const emission = model()['command-definitions'].ReserveSeats.steps.find((s) => s.name === 'SeatsWereReserved');
    eq(emission.parameters.expiresAt, { operator: 'add', leftHandSide: { parameterName: 'now' }, rightHandSide: { duration: 'PT30M' } }, 'set');
    sandbox.state.openEvent = null;
    sandbox.applyModelSource(id, TIME);
  });

  check('a record value’s field and a list’s count are values the pickers offer', () => {
    const slice = { ...sandbox.sliceOf(model(), 'ReserveSeats') };
    const rows = sandbox.valueRowsBeyondReads(model(), [
      [JSON.stringify({ projection: 'Reservation', tags: { courseId: { parameterName: 'courseId' }, reservationId: { parameterName: 'reservationId' } } }), 'r'],
      [JSON.stringify({ parameterName: 'ids' }), 'ids'],
    ], { boundary: [], commandProperties: [{ name: 'ids', propertyType: 'ReservationId', isOptional: false, isList: true }], model: model() });
    eq(rows.map(([v]) => JSON.parse(v)), [
      { projection: 'Reservation', tags: { courseId: { parameterName: 'courseId' }, reservationId: { parameterName: 'reservationId' } }, field: 'seats' },
      { projection: 'Reservation', tags: { courseId: { parameterName: 'courseId' }, reservationId: { parameterName: 'reservationId' } }, field: 'expiresAt' },
      { count: { parameterName: 'ids' } },
    ], 'each field, the count');
    eq(!!slice, true, 'slice');
  });

  check('editing on the pages keeps a duration and arithmetic', () => {
    sandbox.state.slice = 'ReserveSeats';
    const before = model()['command-definitions'].ReserveSeats.steps;
    sandbox.patch('command-definition', 'ReserveSeats', (b) => { b.conditions.splice(1, 1); });
    const steps = model()['command-definitions'].ReserveSeats.steps;
    eq([steps[0], steps[steps.length - 1]], [before[0], before[before.length - 1]], 'the arithmetic rule and emission unchanged');
    const derived = model()['projection-definitions'].GraceEnds;
    sandbox.updateDefinition('projection-definition', id, 'GraceEnds', cleanProjectionBody(projectionDraftFrom(derived)));
    eq(model()['projection-definitions'].GraceEnds, derived, 'the derived computation kept');
    sandbox.applyModelSource(id, TIME);
  });

  // A derived computation over a datetime parameter and a duration
  // parameter has no literal to give it away: it is edited as `+` /
  // `-`, and its type survives the edit – retyping it a number was the
  // bug that once made it read-only.
  check('a derived time computation from parameters is edited and keeps its type', () => {
    sandbox.applyModelSource(id, swap(TIME, 'command ReserveSeats',
      'derived projection Ends (tag courseId: CourseId, start: datetime, hold: duration): datetime {\n  start + hold\n}\n\ncommand ReserveSeats'));
    const derived = model()['projection-definitions'].Ends;
    eq(derived.valueType, 'datetime', 'parsed as a datetime');
    const main = sandbox.document.createElement('div');
    sandbox.state.view = 'projections';
    sandbox.state.projDraft = { name: 'Ends', body: projectionDraftFrom(derived) };
    sandbox.state.projTab = 'definition';
    sandbox.renderProjections(model(), main);
    const text = textOf(main);
    eq(!text.includes('Edit in code'), true, text.slice(0, 600));
    const operator = findAll(main, (n) => n.tag === 'select').find((n) => findAll(n, (o) => o.tag === 'option').some((o) => o.value === 'o:subtract'));
    eq(findAll(operator, (o) => o.tag === 'option').some((o) => o.value === 'o:multiply'), false, 'a time is only added to or taken from');
    operator.onchange({ target: { value: 'o:subtract' } });
    const body = cleanProjectionBody(sandbox.state.projDraft.body);
    eq([body.valueType, body.derived.operator], ['datetime', 'subtract'], 'still a datetime');
    sandbox.state.projDraft = null;
    sandbox.updateDefinition('projection-definition', id, 'Ends', cleanProjectionBody(projectionDraftFrom(derived)));
    eq(model()['projection-definitions'].Ends, derived, 'kept whole');
    eq(sandbox.modelToSource(model()).includes('start + hold'), true, 'printed');
    sandbox.applyModelSource(id, TIME);
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// Descriptions and notes (11.0): every page shows a definition's
// description, its notes and its markers; a description is edited as
// plain text; and an edit on a page keeps them all.
// ---------------------------------------------------------------
{
  const NOTED = `/// The portal.
model "Noted"

@sensitive
tag type EmailAddress = string

tag type CustomerId = string

/// A sign-up.
event CustomerSignedUp { tag customerId: CustomerId, tag email: EmailAddress }

/// Stored before 2024.
@deprecated
event EmailRegistered { tag customerId: CustomerId, tag email: EmailAddress }

/// About a customer.
group Customer (tag customerId: CustomerId) {
  /// Whether the customer exists.
  @unresolved("Does deletion end it?")
  projection exists: boolean = false {
    on CustomerSignedUp => set true
  }
}

/// Whether an email address is taken.
@assumption("Case does not matter")
projection EmailTaken (tag email: EmailAddress): boolean = false {
  on CustomerSignedUp => set true
}

/// A customer signs up.
@external("The domain is not blocked")
@unresolved("Sign-up after deletion?")
command SignUp(customerId: CustomerId, email: EmailAddress) {
  require EmailTaken(email) is false
    else reject "Taken"

  emit CustomerSignedUp { customerId, email }
}
`;
  store.clear();
  sandbox.bumpLogRevision();
  const id = sandbox.createDcbModel('Noted');
  sandbox.applyModelSource(id, NOTED);
  const model = () => projectState()[id];
  sandbox.setActiveModelId(id);
  const page = (view, prepare = () => {}) => {
    const main = sandbox.document.createElement('div');
    sandbox.state.view = view;
    prepare();
    sandbox.paintView(model(), main);
    return main;
  };

  check('every page shows a definition\'s description, notes and markers', () => {
    const commandPage = page('slice', () => { sandbox.state.slice = 'SignUp'; sandbox.state.tab = 'definition'; });
    const noteValues = findAll(commandPage, (n) => n.tag === 'input' && n.attributes.title === 'Empty it to remove the note').map((n) => n.value);
    eq(noteValues, ['The domain is not blocked', 'Sign-up after deletion?'], 'each note, a field of its own');
    const events = textOf(page('events', () => { sandbox.state.openEvent = null; }));
    for (const text of ['A sign-up.', 'Stored before 2024.', 'deprecated']) eq(events.includes(text), true, text);
    const types = textOf(page('types'));
    eq(types.includes('sensitive'), true, types.slice(0, 400));
    const withFields = (tree) => textOf(tree) + ' ' + findAll(tree, (n) => n.tag === 'input').map((n) => n.value).join(' ');
    const projections = withFields(page('projections', () => {
      sandbox.state.projDraft = { name: 'EmailTaken', body: projectionDraftFrom(sandbox.projectionsOf(model()).EmailTaken) };
      sandbox.state.projTab = 'definition';
    }));
    eq(projections.includes('Case does not matter'), true, projections.slice(0, 500));
    const grouped = withFields(page('projections', () => {
      sandbox.state.groupOpen = { Customer: true };
      sandbox.state.projDraft = { name: 'Customer.exists', body: projectionDraftFrom(sandbox.projectionsOf(model())['Customer.exists']) };
    }));
    eq(grouped.includes('Does deletion end it?'), true, 'a grouped projection\'s note');
    sandbox.state.projDraft = null;
    const described = findAll(page('overview'), (n) => n.tag === 'textarea' && n.className === 'note-description');
    eq(described.map((n) => n.value), ['The portal.'], 'the model\'s description, editable');
    const onCommand = findAll(page('slice', () => { sandbox.state.slice = 'SignUp'; }), (n) => n.tag === 'textarea' && n.className === 'note-description');
    eq(onCommand.map((n) => n.value), ['A customer signs up.'], 'a command\'s, editable');
    onCommand[0].onchange({ target: { value: 'Signs a customer up.' } });
    eq(model()['command-definitions'].SignUp.description, 'Signs a customer up.', 'edited from the page');
    sandbox.applyModelSource(id, NOTED);
  });

  check('notes and markers are edited in place, one append each', () => {
    const notesOf = () => findAll(page('slice', () => { sandbox.state.slice = 'SignUp'; sandbox.state.tab = 'definition'; }),
      (n) => n.tag === 'input' && n.attributes.title === 'Empty it to remove the note');
    notesOf()[0].onchange({ target: { value: 'The domain is not on the block list' } });
    eq(model()['command-definitions'].SignUp.externalRules, ['The domain is not on the block list'], 'edited');
    notesOf()[1].onchange({ target: { value: '' } });
    eq(model()['command-definitions'].SignUp.unresolved, undefined, 'emptied, removed');
    const adder = findAll(page('slice', () => { sandbox.state.slice = 'SignUp'; }), (n) => /note-adder/.test(n.className || ''))[0];
    findAll(adder, (n) => n.tag === 'select')[0].onchange({ target: { value: 'unresolved' } });
    findAll(adder, (n) => n.tag === 'input')[0].oninput({ target: { value: 'What if the email changes?' } });
    findAll(adder, (n) => n.tag === 'button' && textOf(n) === '+ note')[0].onclick();
    eq(model()['command-definitions'].SignUp.unresolved, ['What if the email changes?'], 'added');
    eq(sandbox.modelToSource(model()).includes('@unresolved("What if the email changes?")\ncommand SignUp'), true, 'the code view writes it');
    const events = page('events', () => { sandbox.state.openEvent = 'EmailRegistered'; });
    const deprecated = findAll(events, (n) => /note-toggle/.test(n.className || '') && textOf(n).includes('@deprecated'))
      .map((label) => findAll(label, (n) => n.tag === 'input')[0]);
    eq(deprecated.length, 1, 'the open event offers @deprecated');
    deprecated[0].onchange({ target: { checked: false } });
    eq(model()['event-definitions'].EmailRegistered.isDeprecated, undefined, 'unmarked');
    sandbox.state.openEvent = null;
    sandbox.applyModelSource(id, NOTED);
  });

  check('a description is edited as plain text, and empty takes it away', () => {
    sandbox.describeDefinition('command-definition', 'SignUp', 'A customer signs up, once.\nThen confirms.');
    eq(model()['command-definitions'].SignUp.description, 'A customer signs up, once.\nThen confirms.', 'set');
    sandbox.describeDefinition('event-definition', 'EmailRegistered', '   ');
    eq(model()['event-definitions'].EmailRegistered.description, undefined, 'removed');
    sandbox.describeDefinition('projection-definition', 'Customer.exists', 'Exists.');
    eq(model()['group-definitions'].Customer.projections[0].description, 'Exists.', 'a grouped projection');
    sandbox.describeDcbModel(id, 'The whole portal.');
    eq(model().description, 'The whole portal.', 'the model');
    sandbox.applyModelSource(id, NOTED);
    eq(model().description, 'The portal.', 'the text says it again');
  });

  check('editing on the pages keeps descriptions and notes', () => {
    for (const name of ['EmailTaken', 'Customer.exists']) {
      const body = sandbox.projectionsOf(model())[name];
      sandbox.updateDefinition('projection-definition', id, name, cleanProjectionBody(projectionDraftFrom(body)));
      eq(sandbox.projectionsOf(model())[name], body, name);
    }
    const before = model()['command-definitions'].SignUp;
    sandbox.state.slice = 'SignUp';
    sandbox.patch('command-definition', 'SignUp', (b) => { b.conditions[0].rejection = 'Already taken'; });
    const after = model()['command-definitions'].SignUp;
    eq([after.description, after.externalRules, after.unresolved], [before.description, before.externalRules, before.unresolved], 'a command');
    sandbox.applyModelSource(id, NOTED);
  });

  sandbox.clearActiveModelId();
}

// ---------------------------------------------------------------
// The acceptance additions on the pages: a handler taking a record's
// field (G2), list(…) (G1) and count(…) as a value (G3) are shown as
// written, read-only with the way to the code view, kept through an
// unrelated edit, and run in the sandbox.
// ---------------------------------------------------------------
{
  const LISTS = `model "Lists"

tag type MemberId = string
tag type BookId = string
record Shelf { room: string, row: integer }

event BookLent { tag memberId: MemberId, tag bookId: BookId }
event BookReturned { tag memberId: MemberId, tag bookId: BookId }
event MemberLeft { tag memberId: MemberId, tag bookIds: BookId[], lent: integer }
event BookMoved { tag bookId: BookId, shelf: Shelf }

projection Lent (tag memberId: MemberId, tag bookId: BookId): boolean = false {
  on BookLent => set true
  on BookReturned => set false
}

projection BookRoom (tag bookId: BookId): string = null {
  on BookMoved => set event.data.shelf.room
}

derived projection LentCount (tag memberId: MemberId): integer {
  count(list(Lent(memberId, *)))
}

command Lend(memberId: MemberId, bookIds: BookId[]) {
  require count(Lent(memberId, *)) + count(bookIds) <= 3
    else reject "Too many books"

  for each bookId in bookIds => emit BookLent { memberId, bookId }
}

command Leave(memberId: MemberId) {
  emit MemberLeft { memberId, bookIds: list(Lent(memberId, *)), lent: count(list(Lent(memberId, *))) }
}

command Move(bookId: BookId, shelf: Shelf) {
  emit BookMoved { bookId, shelf }
}

command Return(memberId: MemberId, bookId: BookId) {
  emit BookReturned { memberId, bookId }
}
`;
  store.clear();
  sandbox.bumpLogRevision();
  const id = sandbox.createDcbModel('Lists');
  sandbox.applyModelSource(id, LISTS);
  const model = () => projectState()[id];
  sandbox.setActiveModelId(id);
  const page = (name) => {
    const main = sandbox.document.createElement('div');
    sandbox.state.view = 'projections';
    sandbox.state.projDraft = { name, body: projectionDraftFrom(model()['projection-definitions'][name]) };
    sandbox.state.projTab = 'definition';
    sandbox.renderProjections(model(), main);
    return textOf(main);
  };

  check('the pages show list, count and a record\'s field from the event, with the way to edit them', () => {
    eq(advisedOtherwise(model()), [], 'advisory-clean');
    const room = page('BookRoom');
    eq(room.includes('shelf.room') && !room.includes('Edit in code'), true, 'a record\'s field one hop in, picked in the row: ' + room.slice(0, 600));
    eq(cleanProjectionBody(sandbox.state.projDraft.body).handlers, model()['projection-definitions'].BookRoom.handlers, 'painting it changed nothing');
    const derived = page('LentCount');
    eq(derived.includes('count(list(Lent(memberId, *)))') && !derived.includes('Edit in code'), true, derived.slice(0, 600));
    sandbox.state.projDraft = null;
    const decision = textOf(sandbox.stepDecision(model(), sandbox.sliceOf(model(), 'Lend')));
    eq(decision.includes('count(Lent(memberId, *)) + count(bookIds)') && !decision.includes('Edit in code'), true,
      'a sum of a collection and a count, edited through the rule\'s questions: ' + decision.slice(0, 600));
    const lend = model()['command-definitions'].Lend.steps[0].condition;
    eq(sandbox.draftOperand(sandbox.draftFromCondition(lend), 'left'), lend.leftHandSide, 'opens as a sum, no loss');
    sandbox.state.slice = 'Leave';
    sandbox.state.openEvent = 'MemberLeft';
    const emits = textOf(sandbox.stepEmits(model(), sandbox.sliceOf(model(), 'Leave')));
    eq(emits.includes('list(Lent(memberId, *))') && emits.includes('count(list(Lent(memberId, *)))') && !emits.includes('Edit in code'), true,
      'a list and a count of one, edited beside the field: ' + emits.slice(0, 600));
    sandbox.state.openEvent = null;
    for (const fn of ['renderEvents', 'renderOverview', 'renderCoupling', 'renderRuleMap', 'renderEventModel', 'renderMetro']) {
      sandbox[fn](model(), sandbox.document.createElement('div'));
    }
  });

  check('an emission field is set to a collection, a count or a record built here', () => {
    sandbox.closeForms();
    const paint = (name) => sandbox.stepEmits(model(), sandbox.sliceOf(model(), name));
    const buttons = (name, label) => findAll(paint(name), (n) => n.tag === 'button' && textOf(n) === label);
    const withOption = (name, value) => findAll(paint(name), (n) => n.tag === 'select'
      && findAll(n, (o) => o.tag === 'option').some((o) => o.value === value))[0];
    const emitted = (name, event) => model()['command-definitions'][name].steps.find((s) => s.name === event).parameters;
    sandbox.state.slice = 'Leave';
    sandbox.state.openEvent = 'MemberLeft';
    // Opened again and set, each keeps what it was.
    const before = emitted('Leave', 'MemberLeft');
    buttons('Leave', 'Edit')[0].onclick();
    eq([sandbox.state.fieldArith.kind, sandbox.state.fieldArith.draft.fn], ['collect', 'list'], 'a list opens as a collection');
    buttons('Leave', 'Set')[0].onclick();
    buttons('Leave', 'Edit')[1].onclick();
    eq(sandbox.state.fieldArith.counted, true, 'a count of a list opens as its list, counted');
    buttons('Leave', 'Set')[0].onclick();
    eq(emitted('Leave', 'MemberLeft'), before, 'no loss');
    // A count built afresh.
    sandbox.patch('command-definition', 'Leave', (b) => { delete b.publishes[0].parameters.lent; });
    withOption('Leave', ' collect').onchange({ target: { value: ' collect' } });
    eq(sandbox.state.fieldArith.draft.fn, 'count', 'an integer is counted');
    withOption('Leave', 'Lent').onchange({ target: { value: 'Lent' } });
    paint('Leave');
    buttons('Leave', 'Set')[0].onclick();
    eq(emitted('Leave', 'MemberLeft').lent, { collect: 'count', read: { projection: 'Lent', tags: { memberId: { parameterName: 'memberId' }, bookId: { open: true } } } }, 'stored');
    let text = sandbox.modelToSource(model());
    eq(text.includes('lent: count(Lent(memberId, *))'), true, text.slice(text.indexOf('command Leave'), text.indexOf('command Leave') + 300));
    eq(sandbox.parseModelSource(text).diagnostics, [], 'and parses back');
    // A record built here (#5): offered for a record-typed field, its
    // fields each picked from what is in scope.
    sandbox.state.slice = 'Move';
    sandbox.state.openEvent = 'BookMoved';
    sandbox.patch('command-definition', 'Move', (b) => { b.properties.push({ name: 'room', propertyType: 'string' }); });
    withOption('Move', ' record').onchange({ target: { value: ' record' } });
    eq(emitted('Move', 'BookMoved').shelf, { record: { room: { parameterName: 'room' } } }, 'built, a parameter of a field\'s name taken');
    const row = findAll(paint('Move'), (n) => n.tag === 'select'
      && findAll(n, (o) => o.tag === 'option').some((o) => o.value === JSON.stringify({ parameterName: 'shelf', property: 'row' })))[0];
    row.onchange({ target: { value: JSON.stringify({ parameterName: 'shelf', property: 'row' }) } });
    eq(emitted('Move', 'BookMoved').shelf, { record: { room: { parameterName: 'room' }, row: { parameterName: 'shelf', property: 'row' } } }, 'a field picked');
    let printed = sandbox.modelToSource(model());
    eq(printed.includes('emit BookMoved { bookId, shelf: { room, row: shelf.row } }'), true, printed.slice(printed.indexOf('command Move'), printed.indexOf('command Move') + 200));
    eq(advisedOtherwise(model()), [], 'advisory-clean');
    sandbox.patch('command-definition', 'Move', (b) => { b.publishes[0].parameters.shelf = { record: { room: 'Hall', row: 2 } }; });
    const moved = textOf(paint('Move'));
    eq(moved.includes('a record, built here') && moved.includes('Edit in code'), true, 'a literal field is edited in the code view: ' + moved.slice(0, 500));
    sandbox.state.openEvent = null;
    sandbox.applyModelSource(id, LISTS);
  });

  check('a derived count of a list opens as its list, counted, and a list held as it is is typed one', () => {
    const paint = () => {
      const main = sandbox.document.createElement('div');
      sandbox.renderProjections(model(), main);
      return main;
    };
    const buttons = (label) => findAll(paint(), (n) => n.tag === 'button' && textOf(n) === label);
    const before = model()['projection-definitions'].LentCount;
    page('LentCount');
    buttons('Edit')[0].onclick();
    const build = sandbox.state.projDraft.body.derivedBuild;
    eq([build.counted, build.collect.fn], [true, 'list'], 'counted');
    eq(textOf(paint()).includes('count(…) of the list below'), true, 'said');
    buttons('Set')[0].onclick();
    sandbox.autoSaveProjectionDraft();
    eq(model()['projection-definitions'].LentCount, before, 'no loss');
    // A list held as it is: the open tag's type, a list.
    buttons('Edit')[0].onclick();
    delete sandbox.state.projDraft.body.derivedBuild.counted;
    buttons('Set')[0].onclick();
    sandbox.autoSaveProjectionDraft();
    const body = model()['projection-definitions'].LentCount;
    eq([body.valueType, body.isList, body.derived.leftHandSide.collect], ['BookId', true, 'list'], 'a list of book ids');
    const text = sandbox.modelToSource(model());
    eq(text.includes('derived projection LentCount (tag memberId: MemberId): BookId[] {\n  list(Lent(memberId, *))'), true, text.slice(text.indexOf('derived projection'), text.indexOf('derived projection') + 120));
    const parsed = sandbox.parseModelSource(text);
    eq(parsed.diagnostics, [], 'parses back');
    eq(parsed.collections['projection-definition'].LentCount, body, 'identical');
    eq(advisedOtherwise(model()), [], 'advisory-clean');
    // A count of a list compared by == is the count predicate, the
    // notation's one spelling of it.
    const draft = projectionDraftFrom(before);
    Object.assign(draft.derived, { predicate: 'equals', rightHandSide: 2 });
    draft.valueType = 'boolean';
    const compared = cleanProjectionBody(draft);
    eq([compared.derived.predicate, compared.derived.leftHandSide.collect], ['countEquals', 'list'], 'the count predicate');
    sandbox.state.projDraft = null;
    sandbox.applyModelSource(id, LISTS);
  });

  check('an unrelated edit on the pages keeps list, count and a record\'s field', () => {
    for (const name of ['BookRoom', 'LentCount']) {
      const body = model()['projection-definitions'][name];
      sandbox.updateDefinition('projection-definition', id, name, cleanProjectionBody(projectionDraftFrom(body)));
      eq(model()['projection-definitions'][name], body, name);
    }
    const before = model()['command-definitions'].Lend.steps[0];
    sandbox.state.slice = 'Lend';
    sandbox.patch('command-definition', 'Lend', (b) => { b.conditions[0].rejection = 'Three books at most'; });
    eq(model()['command-definitions'].Lend.steps[0].condition, before.condition, 'the count kept');
    const leave = model()['command-definitions'].Leave;
    sandbox.state.slice = 'Leave';
    sandbox.patch('command-definition', 'Leave', () => {});
    eq(model()['command-definitions'].Leave, leave, 'list and count in an emission kept');
    sandbox.applyModelSource(id, LISTS);
  });

  check('the sandbox runs list and count', () => {
    const session = sandbox.session;
    session.reset();
    sandbox.sessionRun(model(), 'Lend', { memberId: 'm1', bookIds: ['b1', 'b2'] });
    sandbox.sessionRun(model(), 'Lend', { memberId: 'm1', bookIds: ['b3', 'b4'] });
    sandbox.sessionRun(model(), 'Leave', { memberId: 'm1' });
    eq(session.log.map((e) => e.type), ['BookLent', 'BookLent', 'MemberLeft'], 'the second refused');
    eq(session.log[2].data, { memberId: 'm1', bookIds: ['b1', 'b2'], lent: 2 }, 'the list and its count');
    session.reset();
  });

  sandbox.clearActiveModelId();
}

// A share link or a fetched file is unpacked under a cap: a few hundred
// kilobytes of gzip can stand for gigabytes of whitespace, and the
// link is unpacked the moment it is opened.
(async () => {
  Object.assign(sandbox, { Blob, Response, ReadableStream, CompressionStream, DecompressionStream, atob, btoa });

  await check('a share link round-trips a model', async () => {
    const encoded = await sandbox.gzipToBase64Url(JSON.stringify({ name: 'M' }));
    eq(await sandbox.decodeShareLink(encoded), { name: 'M' }, 'read back');
  });

  await check('a share link that unpacks past the cap is refused, not unpacked', async () => {
    const encoded = await sandbox.gzipToBase64Url('{"name":"M"' + ' '.repeat(6 * 1024 * 1024) + '}');
    eq(encoded.length < sandbox.SHARE_LINK_MAX_LENGTH, true, 'small enough to get past the length check');
    let message = '';
    try { await sandbox.decodeShareLink(encoded); } catch (error) { message = error.message; }
    eq(/more than 5 MB/.test(message), true, message || 'refused');
  });

  await check('a share link longer than any model needs is refused before it is decoded', async () => {
    let message = '';
    try { await sandbox.decodeShareLink('A'.repeat(sandbox.SHARE_LINK_MAX_LENGTH + 1)); } catch (error) { message = error.message; }
    eq(/too long/.test(message), true, message || 'refused');
  });

  // A file someone else hosts, fetched – `fetch` stubbed per check.
  const loadFrom = async (url, respond) => {
    const asked = [];
    sandbox.fetch = async (target) => { asked.push(target); return respond(target); };
    let model = null;
    let message = '';
    try { model = await sandbox.loadModelFromUrl(url); } catch (error) { message = error.message; }
    delete sandbox.fetch;
    return { asked, model, message };
  };
  const json = (body, init) => new Response(JSON.stringify(body), init);

  await check('a URL is fetched as it is and its JSON read', async () => {
    const raw = 'https://gist.githubusercontent.com/u/abc123/raw/model.dcb.json';
    const { asked, model } = await loadFrom(raw, () => json({ name: 'M' }));
    eq(asked, [raw], 'fetched as given');
    eq(model, { name: 'M' }, 'read');
  });

  await check('a gist page address is read through the API, from its .json file', async () => {
    const { asked, model } = await loadFrom('https://gist.github.com/someone/0f1e2d3c4b', () => json({
      files: {
        'README.md': { filename: 'README.md', content: '# notes' },
        'course.dcb.json': { filename: 'course.dcb.json', content: '{"name":"M"}' },
      },
    }));
    eq(asked, ['https://api.github.com/gists/0f1e2d3c4b'], 'the API');
    eq(model, { name: 'M' }, 'the .json file');
  });

  await check('a gist’s .dcb.json file is preferred over another .json file', async () => {
    const { model } = await loadFrom('https://gist.github.com/someone/0f1e2d3c4b', () => json({
      files: {
        'package.json': { filename: 'package.json', content: '{"name":"P"}' },
        'course.dcb.json': { filename: 'course.dcb.json', content: '{"name":"M"}' },
      },
    }));
    eq(model, { name: 'M' }, 'the .dcb.json file');
  });

  await check('a truncated gist file is fetched whole from its raw URL', async () => {
    const rawUrl = 'https://gist.githubusercontent.com/someone/0f1e/raw/1/m.dcb.json';
    const { asked, model } = await loadFrom('https://gist.github.com/0f1e', (target) => (target === rawUrl
      ? json({ name: 'M' })
      : json({ files: { 'm.dcb.json': { filename: 'm.dcb.json', content: '{"na', truncated: true, raw_url: rawUrl } } })));
    eq(asked, ['https://api.github.com/gists/0f1e', rawUrl], 'then the raw URL');
    eq(model, { name: 'M' }, 'read whole');
  });

  await check('a gist with no .json file among several is refused', async () => {
    const { message } = await loadFrom('https://gist.github.com/someone/0f1e', () => json({
      files: { 'a.md': { filename: 'a.md', content: '' }, 'b.txt': { filename: 'b.txt', content: '' } },
    }));
    eq(/no \.json file/.test(message), true, message || 'refused');
  });

  await check('GitHub refusing a gist points at the Raw link', async () => {
    const { message } = await loadFrom('https://gist.github.com/someone/0f1e', () => json({}, { status: 403 }));
    eq(/Raw link/.test(message), true, message || 'refused');
  });

  await check('what fails to load says why, as a message for whoever pasted the address', async () => {
    eq((await loadFrom('https://x.test/m.dcb.json', () => json({}, { status: 404, statusText: 'Not Found' }))).message,
      'That file was not loaded: its host answered 404 Not Found.', 'a status');
    eq(/could not be reached/.test((await loadFrom('https://x.test/m.dcb.json', () => { throw new TypeError('Failed to fetch'); })).message),
      true, 'no response at all');
    eq(/not JSON/.test((await loadFrom('https://x.test/m.html', () => new Response('<html>'))).message), true, 'not JSON');
  });

  finish();
})();
