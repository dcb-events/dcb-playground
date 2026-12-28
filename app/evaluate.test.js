// ============================================================
// DCB Playground – evaluation tests.
//
// Exercises `evaluate.js` against the five models the playground
// ships, because those are the models the language was designed
// against: a command driven here is the command a modeller would drive
// in the interface, and a rule that fails here is the rule they would
// see fail.
//
// Run with `node app/evaluate.test.js`. No dependencies and no runner –
// the playground has neither, and a test suite that needed a build step
// would be the first thing in this project to need one.
//
// `model.js` and `evaluate.js` are classic scripts, so they are loaded
// into one `vm` context with a stubbed `localStorage` rather than
// required – the sandbox, the loader and the assertions live in
// `test-harness.js`, shared with the other two suites.
// ============================================================
const { createSandbox, loadApp, makeChecker } = require('./test-harness.js');

const { sandbox, store } = createSandbox();
loadApp(sandbox, ['model.js', 'evaluate.js'], {
  trailer: 'globalThis.PREDEFINED_MODELS = PREDEFINED_MODELS; globalThis.DEF_COLLECTIONS = DEF_COLLECTIONS;'
    + ' globalThis.DomainError = DomainError; globalThis.EVENT_LOG_KEY = EVENT_LOG_KEY;',
});
const { check, eq, finish } = makeChecker();

// Many fixtures here record events by hand that no command of theirs
// emits, so the advisory saying so (11.0) is left out where a check is
// about something else; the shipped models are held to it whole.
const UNEMITTED = /^No command emits it\./;
const advisedOtherwise = (model) => sandbox.modelAdvisories(model).filter((a) => !UNEMITTED.test(a.message));

// Clearing the store is a write `appendEvents` never sees, so the
// projection cache is told the world moved underneath it.
function resetStore() {
  store.clear();
  sandbox.bumpLogRevision();
}

const PREDEFINED_INDEX = (slug) => sandbox.PREDEFINED_MODELS.findIndex((m) => m.slug === slug);

// The course example as a 10.x document stated it with entities – what
// `course-entities` shipped as until 11.0: `course-simple` with each of
// its projections bound by the entity it is about, and every rule
// reading the entity's property where the shipped model reads the
// projection in place. Imported, it is the course example in groups,
// `course.status` and all (`GROUPED`) – which is also what the import
// conversion is tested against.
const LEGACY_ENTITIES = {
  Student: { icon: '🧑‍🎓', lifecycle: 'exists', properties: [
    ['exists', 'StudentExists'], ['subscriptionCount', 'StudentSubscriptionCount']] },
  Course: { icon: '📚', lifecycle: 'status', properties: [
    ['status', 'CourseStatus'], ['capacity', 'CourseCapacity'],
    ['subscriptionCount', 'CourseSubscriptionCount'], ['subscribedStudentIds', 'CourseSubscribedStudentIds']] },
};
function legacyEnvelope(index = PREDEFINED_INDEX('course-simple'), entities = LEGACY_ENTITIES) {
  resetStore();
  const id = sandbox.loadPredefinedModel(index);
  const envelope = deepClone(buildShareEnvelope(sandbox.projectState()[id], []));
  envelope.$schema = 'https://dcb.events/schemas/model/v10.json';
  envelope.dcbModelVersion = '10.0';
  delete envelope.groupDefinitions;
  envelope.entityDefinitions = Object.entries(entities).map(([name, { icon, lifecycle, properties, identifierType }]) => ({
    name, icon, ...(identifierType ? { identifierType } : {}),
    properties: properties.map(([property, projection]) => ({ name: property, projection })), lifecycle,
  }));
  const owner = new Map();
  for (const [name, { properties }] of Object.entries(entities)) {
    for (const [property, projection] of properties) owner.set(projection, [name, property]);
  }
  for (const command of envelope.commandDefinitions) {
    const bindings = [];
    const toEntity = (operand) => {
      if (Array.isArray(operand)) return operand.map(toEntity);
      if (!operand || typeof operand !== 'object') return operand;
      if (operand.projection !== undefined && owner.has(operand.projection)) {
        const [entity, property] = owner.get(operand.projection);
        const alias = entity.charAt(0).toLowerCase() + entity.slice(1);
        if (!bindings.some((b) => b.alias === alias)) bindings.push({ alias, entity, id: Object.values(operand.tags)[0] });
        return { alias, property };
      }
      return Object.fromEntries(Object.entries(operand).map(([key, value]) => [key, toEntity(value)]));
    };
    Object.assign(command, sandbox.commandLists(command));
    delete command.steps;
    command.conditions = toEntity(command.conditions);
    command.publishes = toEntity(command.publishes);
    command.boundary = [...bindings, ...command.boundary];
  }
  return envelope;
}
const GROUPED = 'grouped';

function open_(index) {
  if (index === GROUPED) {
    const envelope = legacyEnvelope();
    resetStore();
    const { modelId } = importModelFromEnvelope(envelope);
    return { id: modelId, model: () => sandbox.projectState()[modelId] };
  }
  resetStore();
  const id = sandbox.loadPredefinedModel(index);
  return { id, model: () => sandbox.projectState()[id] };
}

function build(index) {
  return open_(index).model();
}

// A group member's value, read the way a group binding reads it: the
// qualified projection, by the group's tag.
function foldMember(model, log, group, member, id, args) {
  const tag = model['group-definitions'][group].tag;
  return foldProjection(model, log, `${group}.${member}`, { tags: { [tag.name]: id }, args: args || {} });
}

const SIMPLE = PREDEFINED_INDEX('course-simple');
const SEQUENCE = PREDEFINED_INDEX('course-sequence');
const TENANT = PREDEFINED_INDEX('course-tenant');
const PRICING = PREDEFINED_INDEX('pricing-simple');

const {
  evaluateCommand, foldProjection, tagsOfEvent,
  deriveThen, runScenario,
  deriveProjectionScenarioThen, runProjectionScenario,
  removeDefinition, renameDefinition, renameMember, reorderDefinitions,
  createDcbModel,
  generateId, scenarioName, deepClone, evSuccessor,
  definitionsToSchema, buildShareEnvelope, importModelFromEnvelope,
  envelopeVersionWarning, modelMatchingEnvelope, commandRejections,
} = sandbox;

// Most fixtures here state a command the way it reads without branches
// – its rules, then what it emits – and edit it so. `lists` gives a
// stored command that way (a copy, its `steps` kept), and the writers
// below put the two lists back into the steps they came from
// (`withCommandLists`), so a branch a fixture has is never lost.
function lists(body) {
  const copy = deepClone(body);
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

// A fresh, empty model – for the ad-hoc identifier-type fixtures
// below, which want a minimal model rather than one of the five shipped
// models.
function openBlank(name) {
  resetStore();
  const id = createDcbModel(name || 'Ad-hoc');
  return { id, model: () => sandbox.projectState()[id] };
}

// A fresh model with a counter in a group, read through a group alias
// – a fixture no PREDEFINED_MODELS example carries. `Tick` reads it
// through its boundary, as `counter.total`.
function openCounter() {
  const { id, model } = openBlank('Counter');
  sandbox.createGroup(id, 'Counter', { name: 'counterId', tagType: 'CounterId' });
  addTaggedEvent(id, 'Ticked', {
    properties: [{ name: 'counterId', propertyType: 'CounterId', isOptional: false, isList: false }],
  });
  addDefinition('projection-definition', id, 'Counter.total', {
    valueType: 'integer',
    isList: false,
    initialValue: 0,
    handlers: [{ event: 'Ticked', operation: 'increment', value: 1 }],
  });
  addDefinition('command-definition', id, 'Tick', {
    properties: [{ name: 'counterId', propertyType: 'CounterId', isOptional: false, isList: false }],
    boundary: [{ alias: 'counter', group: 'Counter', tags: { counterId: { parameterName: 'counterId' } } }],
    conditions: [{ leftHandSide: { alias: 'counter', property: 'total' }, predicate: 'lessThan', rightHandSide: 3 }],
    publishes: [{ name: 'Ticked', parameters: { counterId: { parameterName: 'counterId' } } }],
  });
  return { id, model };
}

// Drives a command and appends what it published, so a fixture is built
// the way the sandbox will build one.
function drive(model, log, command, args) {
  const result = evaluateCommand(model, log, command, args);
  if (result.outcome !== 'published') {
    throw new Error(`${command} was refused by ${result.failedRule.text}`);
  }
  log.push(...result.events);
  return result;
}

// ---------------------------------------------------------------
// 1. Course example, identifiers supplied by the caller.
// ---------------------------------------------------------------
{
  const model = build(GROUPED);

  check('define a course, then a student, then subscribe', () => {
    const log = [];
    drive(model, log, 'DefineCourse', { courseId: 'c1', capacity: 2 });
    eq(log[0], { type: 'CourseDefined', data: { courseId: 'c1', capacity: 2 } });
    drive(model, log, 'RegisterStudent', { studentId: 's1' });
    drive(model, log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' });
    eq(log.length, 3, 'log length');
    eq(foldMember(model, log, 'Course', 'subscriptionCount', 'c1'), 1, 'subscriptionCount');
    eq(foldMember(model, log, 'Course', 'subscribedStudentIds', 'c1'), ['s1'], 'subscribers');
    eq(foldMember(model, log, 'Student', 'exists', 's1'), true, 'the student exists');
  });

  check('a course cannot be defined twice', () => {
    const log = [];
    drive(model, log, 'DefineCourse', { courseId: 'c1', capacity: 2 });
    const result = evaluateCommand(model, log, 'DefineCourse', { courseId: 'c1', capacity: 5 });
    eq(result.outcome, 'rejected', 'outcome');
    eq(result.failedRule.text, 'course.status == NonExistent', 'rule');
    eq(result.failedRule.leftValue, 'Existent', 'left value');
  });

  check('a full course refuses the next subscription', () => {
    const log = [];
    drive(model, log, 'DefineCourse', { courseId: 'c1', capacity: 1 });
    for (const id of ['s1', 's2']) drive(model, log, 'RegisterStudent', { studentId: id });
    drive(model, log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' });
    const result = evaluateCommand(model, log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's2' });
    eq(result.outcome, 'rejected', 'outcome');
    eq(result.failedRule.text, 'course.subscriptionCount < course.capacity', 'rule');
    eq([result.failedRule.leftValue, result.failedRule.rightValue], [1, 1], 'values');
  });

  check('the same student cannot subscribe twice', () => {
    const log = [];
    drive(model, log, 'DefineCourse', { courseId: 'c1', capacity: 9 });
    drive(model, log, 'RegisterStudent', { studentId: 's1' });
    drive(model, log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' });
    const result = evaluateCommand(model, log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' });
    eq(result.outcome, 'rejected', 'outcome');
    eq(result.failedRule.text, 'not(course.subscribedStudentIds contains studentId)', 'rule');
  });

  check('unsubscribing puts the capacity back', () => {
    const log = [];
    drive(model, log, 'DefineCourse', { courseId: 'c1', capacity: 1 });
    for (const id of ['s1', 's2']) drive(model, log, 'RegisterStudent', { studentId: id });
    drive(model, log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' });
    drive(model, log, 'UnsubscribeStudentFromCourse', { courseId: 'c1', studentId: 's1' });
    eq(foldMember(model, log, 'Course', 'subscriptionCount', 'c1'), 0, 'count');
    eq(foldMember(model, log, 'Course', 'subscribedStudentIds', 'c1'), [], 'subscribers');
    drive(model, log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's2' });
  });

  check('tags come from identifier-typed properties', () => {
    eq(tagsOfEvent(model, 'StudentSubscribedToCourse', { courseId: 'c1', studentId: 's1' }),
      ['CourseId:c1', 'StudentId:s1'], 'tags');
    eq(tagsOfEvent(model, 'CourseDefined', { courseId: 'c1', capacity: 3 }), ['CourseId:c1'], 'tags');
  });

  check('one instance never sees another instance events', () => {
    const log = [];
    drive(model, log, 'DefineCourse', { courseId: 'c1', capacity: 5 });
    drive(model, log, 'DefineCourse', { courseId: 'c2', capacity: 7 });
    eq(foldMember(model, log, 'Course', 'capacity', 'c1'), 5, 'c1 capacity');
    eq(foldMember(model, log, 'Course', 'capacity', 'c2'), 7, 'c2 capacity');
    eq(foldMember(model, log, 'Course', 'status', 'c3'), 'NonExistent', 'unseen instance');
  });
}

// ---------------------------------------------------------------
// 2. Identifiers minted by a parameterless projection.
// ---------------------------------------------------------------
{
  const model = build(SEQUENCE);

  check('the numbering issues c1, c2, c3', () => {
    const log = [];
    eq(foldProjection(model, log, 'CourseNumbering', {}), 'c1', 'before anything');
    drive(model, log, 'DefineCourse', { capacity: 10 });
    eq(log[0].data.courseId, 'c1', 'first id');
    eq(foldProjection(model, log, 'CourseNumbering', {}), 'c2', 'after one');
    drive(model, log, 'DefineCourse', { capacity: 10 });
    drive(model, log, 'DefineCourse', { capacity: 10 });
    eq(log.map((e) => e.data.courseId), ['c1', 'c2', 'c3'], 'ids');
  });

  check('a minted command has no conditions left to fail', () => {
    const log = [];
    const result = evaluateCommand(model, log, 'DefineCourse', { capacity: 1 });
    eq(result.outcome, 'published', 'outcome');
    eq(result.reads.courseNumbering,
      { kind: 'projection', projection: 'CourseNumbering', tags: [], arguments: {}, value: 'c1' }, 'reads');
  });
}

// ---------------------------------------------------------------
// 3. A parameterised projection: numbering restarts per tenant.
// ---------------------------------------------------------------
{
  const model = build(TENANT);

  check('course numbers restart per tenant, ids do not', () => {
    const log = [];
    drive(model, log, 'RegisterTenant', { tenantId: 't1' });
    drive(model, log, 'RegisterTenant', { tenantId: 't2' });
    drive(model, log, 'DefineCourse', { tenantId: 't1', capacity: 5 });
    drive(model, log, 'DefineCourse', { tenantId: 't1', capacity: 5 });
    drive(model, log, 'DefineCourse', { tenantId: 't2', capacity: 5 });

    const defined = log.filter((e) => e.type === 'CourseDefined');
    eq(defined.map((e) => e.data.courseId), ['c1', 'c2', 'c3'], 'ids stay global');
    eq(defined.map((e) => e.data.courseNumber), ['1', '2', '1'], 'numbers restart');
    eq(foldProjection(model, log, 'TenantCourseNumbering', { tags: { tenantId: 't1' } }), '3', 't1 next');
    eq(foldProjection(model, log, 'TenantCourseNumbering', { tags: { tenantId: 't2' } }), '2', 't2 next');
  });

  check('a course cannot be defined for an unregistered tenant', () => {
    const result = evaluateCommand(model, [], 'DefineCourse', { tenantId: 't9', capacity: 5 });
    eq(result.outcome, 'rejected', 'outcome');
    eq(result.failedRule.text, 'TenantExists(tenantId) isTrue', 'rule');
  });
}

// ---------------------------------------------------------------
// 4. Schedules: chained group bindings and fan-out.
//
// What `course-schedules` was until 11.0, in groups: a slot is an hour,
// a course occupies some, and a student is never in two courses at
// once – checked against each course's current schedule, read through
// a group binding fanned out over the student's courses. Rescheduling
// reads the subscribers, then all of their courses; with `excluding`
// gone, those include the course being rescheduled, as of its old
// slots.
// ---------------------------------------------------------------
function openSchedules() {
  const { id, model } = open_(GROUPED);
  const list = (name, propertyType) => ({ name, propertyType, isOptional: false, isList: true });
  const one = (name, propertyType) => ({ name, propertyType, isOptional: false, isList: false });
  const of = (alias, property) => ({ alias, property });
  addDefinition('custom-type-definition', id, 'TimeSlot', {
    schema: { type: 'string', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}$' },
  });
  const defined = deepClone(model()['event-definitions'].CourseDefined);
  defined.properties.push(list('slots', 'TimeSlot'));
  updateDefinition('event-definition', id, 'CourseDefined', defined);
  addTaggedEvent(id, 'CourseRescheduled', { properties: [one('courseId', 'CourseId'), list('slots', 'TimeSlot')] });
  addDefinition('projection-definition', id, 'Course.slots', {
    valueType: 'TimeSlot', isList: true, initialValue: [],
    handlers: [
      { event: 'CourseDefined', operation: 'set', value: { eventProperty: 'slots' } },
      { event: 'CourseRescheduled', operation: 'set', value: { eventProperty: 'slots' } },
    ],
  });
  addDefinition('projection-definition', id, 'Student.subscribedCourseIds', {
    valueType: 'CourseId', isList: true, initialValue: [],
    handlers: [
      { event: 'StudentSubscribedToCourse', operation: 'append', value: { eventProperty: 'courseId' } },
      { event: 'StudentUnsubscribedFromCourse', operation: 'remove', value: { eventProperty: 'courseId' } },
    ],
  });
  const define = lists(model()['command-definitions'].DefineCourse);
  define.properties.push(list('slots', 'TimeSlot'));
  define.publishes[0].parameters.slots = { parameterName: 'slots' };
  updateDefinition('command-definition', id, 'DefineCourse', define);
  const subscribe = lists(model()['command-definitions'].SubscribeStudentToCourse);
  subscribe.boundary.push({ alias: 'others', group: 'Course',
    tags: { courseId: { each: of('student', 'subscribedCourseIds') } } });
  subscribe.conditions.push({ leftHandSide: of('others', 'slots'), predicate: 'containsAny',
    rightHandSide: of('course', 'slots'), negate: true, rejection: 'Course clashes with the student\'s schedule' });
  updateDefinition('command-definition', id, 'SubscribeStudentToCourse', subscribe);
  addDefinition('command-definition', id, 'RescheduleCourse', {
    properties: [one('courseId', 'CourseId'), list('slots', 'TimeSlot')],
    boundary: [
      { alias: 'course', group: 'Course', tags: { courseId: { parameterName: 'courseId' } } },
      { alias: 'students', group: 'Student', tags: { studentId: { each: of('course', 'subscribedStudentIds') } } },
      { alias: 'theirs', group: 'Course', tags: { courseId: { each: of('students', 'subscribedCourseIds') } } },
    ],
    conditions: [
      { leftHandSide: of('course', 'status'), predicate: 'equals', rightHandSide: { enumMember: 'Existent' },
        rejection: 'Course is not active' },
      { leftHandSide: of('theirs', 'slots'), predicate: 'containsAny', rightHandSide: { parameterName: 'slots' },
        negate: true, rejection: 'Slots clash with a subscriber\'s course' },
    ],
    publishes: [{ name: 'CourseRescheduled',
      parameters: { courseId: { parameterName: 'courseId' }, slots: { parameterName: 'slots' } } }],
  });
  return { id, model };
}

{
  const { model: current } = openSchedules();
  const model = current();

  const setUp = () => {
    const log = [];
    drive(model, log, 'DefineCourse', { courseId: 'c1', capacity: 9, slots: ['2026-03-01T09'] });
    drive(model, log, 'DefineCourse', { courseId: 'c2', capacity: 9, slots: ['2026-03-01T09'] });
    drive(model, log, 'DefineCourse', { courseId: 'c3', capacity: 9, slots: ['2026-03-01T11'] });
    drive(model, log, 'RegisterStudent', { studentId: 's1' });
    return log;
  };

  check('the schedules model is advisory-clean', () => {
    eq(sandbox.modelAdvisories(model), [], 'advisories');
  });

  check('a student cannot join two courses in the same slot', () => {
    const log = setUp();
    drive(model, log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' });
    const result = evaluateCommand(model, log, 'SubscribeStudentToCourse', { courseId: 'c2', studentId: 's1' });
    eq(result.outcome, 'rejected', 'outcome');
    eq(result.failedRule.text, 'not(others.slots containsAny course.slots)', 'rule');
    eq(result.reads.others.fanned, true, 'others fanned out');
    eq(result.reads.others.instances.map((i) => [i.id, Object.keys(i.properties)]), [['c1', ['slots']]],
      'one instance per course the student holds, each read for its slots alone');
  });

  check('a free slot is accepted', () => {
    const log = setUp();
    drive(model, log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' });
    drive(model, log, 'SubscribeStudentToCourse', { courseId: 'c3', studentId: 's1' });
    eq(foldMember(model, log, 'Student', 'subscribedCourseIds', 's1'), ['c1', 'c3'], 'courses');
  });

  check('a fanned group binding is one query item, of the members its rules read', () => {
    const items = sandbox.deriveDcb(model, model['command-definitions'].SubscribeStudentToCourse).items;
    const others = items.filter((item) => item.alias === 'others');
    eq(others.length, 1, 'one item');
    eq(others[0].fannedOut, true, 'fanned out');
    eq(others[0].tags, ['CourseId:{each student.subscribedCourseIds}'], 'by each of the student\'s courses');
    eq(others[0].types, ['CourseDefined', 'CourseRescheduled'], 'and only the slots\' events');
    eq(others[0].readProperties, ['slots'], 'which it says');
    const course = items.find((item) => item.alias === 'course');
    eq(course.readProperties, ['capacity', 'slots', 'status', 'subscribedStudentIds', 'subscriptionCount'],
      'the course, for what its rules read of it');
  });

  check('rescheduling onto a subscriber\'s other course is refused', () => {
    const log = setUp();
    drive(model, log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' });
    drive(model, log, 'SubscribeStudentToCourse', { courseId: 'c3', studentId: 's1' });
    const result = evaluateCommand(model, log, 'RescheduleCourse',
      { courseId: 'c1', slots: ['2026-03-01T11'] });
    eq(result.outcome, 'rejected', 'outcome');
    eq(result.failedRule.text, 'not(theirs.slots containsAny slots)', 'rule');
  });

  check('a course with no subscribers reschedules freely', () => {
    const log = setUp();
    drive(model, log, 'RescheduleCourse', { courseId: 'c2', slots: ['2026-03-01T11'] });
    eq(foldMember(model, log, 'Course', 'slots', 'c2'), ['2026-03-01T11'], 'slots');
  });
}

// ---------------------------------------------------------------
// 5. A cart: composite list values, fan-out and zipping.
// ---------------------------------------------------------------
{
  const model = build(PRICING);

  const setUp = () => {
    const log = [];
    drive(model, log, 'DefineProduct', { productId: 'p1', price: 100 });
    drive(model, log, 'DefineProduct', { productId: 'p2', price: 250 });
    return log;
  };

  check('an order at the current prices is accepted', () => {
    const log = setUp();
    const result = drive(model, log, 'OrderProducts', {
      orderId: 'o1',
      items: [{ productId: 'p1', price: 100 }, { productId: 'p2', price: 250 }],
    });
    eq(result.events[0].type, 'ProductsOrdered', 'event');
    eq(result.events[0].data.items.length, 2, 'items');
  });

  check('one stale line refuses the whole cart', () => {
    const log = setUp();
    const result = evaluateCommand(model, log, 'OrderProducts', {
      orderId: 'o1',
      items: [{ productId: 'p1', price: 100 }, { productId: 'p2', price: 999 }],
    });
    eq(result.outcome, 'rejected', 'outcome');
    eq(result.failedRule.atInstance, 1, 'which line');
    eq(result.failedRule.leftValue, 250, 'the real price');
    eq(result.failedRule.rightValue, 999, 'the price shown');
  });

  check('prices are checked line by line, not against any price in the cart', () => {
    const log = setUp();
    // Both prices are real, but swapped between the products.
    const result = evaluateCommand(model, log, 'OrderProducts', {
      orderId: 'o1',
      items: [{ productId: 'p1', price: 250 }, { productId: 'p2', price: 100 }],
    });
    eq(result.outcome, 'rejected', 'outcome');
    eq(result.failedRule.atInstance, 0, 'the first line');
  });

  check('an order tags every product in the cart', () => {
    eq(tagsOfEvent(model, 'ProductsOrdered', {
      orderId: 'o1',
      items: [{ productId: 'p1', price: 1 }, { productId: 'p2', price: 2 }],
    }), ['OrderId:o1', 'ProductId:p1', 'ProductId:p2'], 'tags');
  });
}

// ---------------------------------------------------------------
// 7. Broken inputs are not rejections.
// ---------------------------------------------------------------
{
  const model = build(GROUPED);

  const broken = (what, fn) => check(what, () => {
    try {
      fn();
    } catch (error) {
      if (error.name !== 'EvaluationError') throw new Error(`threw ${error.name}: ${error.message}`);
      return;
    }
    throw new Error('did not fail');
  });

  broken('a missing argument is broken, not rejected',
    () => evaluateCommand(model, [], 'DefineCourse', { courseId: 'c1' }));
  broken('an unknown command is broken',
    () => evaluateCommand(model, [], 'NoSuchCommand', {}));
  broken('an unknown group member is broken',
    () => foldMember(model, [], 'Course', 'nope', 'c1'));
  broken('a projection read tagged by no value is broken',
    () => foldProjection(build(TENANT), [], 'TenantCourseNumbering', { tags: [{ type: 'TenantId', value: null }] }));
}

// ---------------------------------------------------------------
// 8. The predicates and operands the shipped models do not reach.
//
// Six of the sixteen predicates appear in a seed. The rest are checked
// by swapping a condition into a command in memory – the model is a
// plain object, so this is the same body the interface would have
// written, without needing a seventh example model to hold it.
// ---------------------------------------------------------------
{
  const model = build(GROUPED);

  // One course at capacity 5 with a single subscriber.
  const log = [];
  drive(model, log, 'DefineCourse', { courseId: 'c1', capacity: 5 });
  drive(model, log, 'RegisterStudent', { studentId: 's1' });
  drive(model, log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' });

  const archive = model['command-definitions'].ArchiveCourse;
  const original = archive.steps;

  // ArchiveCourse binds `course` and takes `courseId`, so any condition
  // over the course's state can stand in for its own.
  const holds = (condition) => {
    archive.steps = sandbox.withCommandLists(original, [{ ...condition, rejection: 'No' }], lists(archive).publishes);
    try {
      return evaluateCommand(model, log, 'ArchiveCourse', { courseId: 'c1' }).outcome === 'published';
    } finally {
      archive.steps = original;
    }
  };

  const of = (property) => ({ alias: 'course', property });

  check('unary predicates', () => {
    eq(holds({ leftHandSide: of('subscribedStudentIds'), predicate: 'isNotEmpty' }), true, 'isNotEmpty');
    eq(holds({ leftHandSide: of('subscribedStudentIds'), predicate: 'isEmpty' }), false, 'isEmpty');
    eq(holds({ leftHandSide: true, predicate: 'isTrue' }), true, 'isTrue on a literal');
    eq(holds({ leftHandSide: false, predicate: 'isFalse' }), true, 'isFalse on a literal');
  });

  check('counting predicates count the list, not compare it', () => {
    eq(holds({ leftHandSide: of('subscribedStudentIds'), predicate: 'countEquals', rightHandSide: 1 }), true, 'countEquals');
    eq(holds({ leftHandSide: of('subscribedStudentIds'), predicate: 'countGreaterThan', rightHandSide: 0 }), true, 'countGreaterThan');
    eq(holds({ leftHandSide: of('subscribedStudentIds'), predicate: 'countLessThan', rightHandSide: 1 }), false, 'countLessThan');
  });

  check('ordering predicates', () => {
    eq(holds({ leftHandSide: of('capacity'), predicate: 'greaterThan', rightHandSide: 4 }), true, 'greaterThan');
    eq(holds({ leftHandSide: of('capacity'), predicate: 'greaterThanOrEquals', rightHandSide: 5 }), true, 'greaterThanOrEquals');
    eq(holds({ leftHandSide: of('capacity'), predicate: 'lessThanOrEquals', rightHandSide: 5 }), true, 'lessThanOrEquals');
    eq(holds({ leftHandSide: of('capacity'), predicate: 'lessThan', rightHandSide: 5 }), false, 'lessThan');
  });

  check('string predicates', () => {
    eq(holds({ leftHandSide: of('status'), predicate: 'startsWith', rightHandSide: 'Exist' }), true, 'startsWith');
    eq(holds({ leftHandSide: of('status'), predicate: 'endsWith', rightHandSide: 'tent' }), true, 'endsWith');
    eq(holds({ leftHandSide: of('status'), predicate: 'startsWith', rightHandSide: 'Non' }), false, 'startsWith, not');
  });

  check('a string predicate over null holds for nothing', () => {
    // String(null) is "null": "annulled" contained it, and it started
    // "nu". No value is no text, so nothing is in it or begins it.
    const apply = (predicate, left, right) => sandbox.evApplyPredicate({ predicate }, left, right);
    eq(apply('contains', 'annulled', null), false, 'contains null');
    eq(apply('startsWith', null, 'nu'), false, 'null startsWith');
    eq(apply('endsWith', 'null', null), false, 'endsWith null');
    eq(apply('startsWith', 'nu', null), false, 'startsWith null');
    eq(apply('contains', null, 'x'), false, 'null contains');
    eq(apply('contains', ['a', null], null), true, 'a list may still hold a null');
  });

  check('negate inverts whatever it wraps', () => {
    eq(holds({ leftHandSide: of('capacity'), predicate: 'equals', rightHandSide: 5, negate: true }), false, 'negated equals');
    eq(holds({ leftHandSide: of('capacity'), predicate: 'equals', rightHandSide: 9, negate: true }), true, 'negated equals, not');
  });

  check('a status compares as its member name, wrapped or bare', () => {
    eq(holds({ leftHandSide: of('status'), predicate: 'equals', rightHandSide: { enumMember: 'Existent' } }), true, 'wrapped');
    eq(holds({ leftHandSide: of('status'), predicate: 'equals', rightHandSide: 'Existent' }), true, 'bare');
  });
}

// ---------------------------------------------------------------
// 9. Successors keep the width they were written with.
// ---------------------------------------------------------------
{
  const model = build(TENANT);

  check('a zero-padded numbering keeps its padding until it outgrows it', () => {
    model['projection-definitions'].TenantCourseNumbering.initialValue = '008';
    const log = [];
    drive(model, log, 'RegisterTenant', { tenantId: 't1' });
    for (let i = 0; i < 3; i++) drive(model, log, 'DefineCourse', { tenantId: 't1', capacity: 1 });
    eq(log.filter((e) => e.type === 'CourseDefined').map((e) => e.data.courseNumber),
      ['008', '009', '010'], 'numbers');
  });
}


// ---------------------------------------------------------------
// 10. Scenarios: storage, drift, and what a rename has to carry.
// ---------------------------------------------------------------
{
  // A scenario over the simple course model: one course defined, one
  // student registered, and a subscription that succeeds.
  const scenarioBody = () => ({
    command: 'SubscribeStudentToCourse',
    given: [
      { event: 'CourseDefined', data: { courseId: 'c1', capacity: 2 } },
      { event: 'StudentRegistered', data: { studentId: 's1' } },
    ],
    when: { arguments: { courseId: 'c1', studentId: 's1' } },
  });

  const store_ = (id, model, body) => {
    const complete = { ...body, then: deriveThen(model, body) };
    const key = generateId();
    addDefinition('scenario-definition', id, key, complete);
    return key;
  };

  check('a scenario is stored, derived and runs current', () => {
    const { id, model } = open_(GROUPED);
    const key = store_(id, model(), scenarioBody());
    const stored = model()['scenario-definitions'][key];
    eq(stored.then.outcome, 'published', 'derived outcome');
    eq(stored.then.events, [{ type: 'StudentSubscribedToCourse', data: { courseId: 'c1', studentId: 's1' } }], 'derived events');
    eq(runScenario(model(), stored).status, 'current', 'status');
  });

  check('a scenario is named from its outcome unless it says otherwise', () => {
    const { id, model } = open_(GROUPED);
    const key = store_(id, model(), scenarioBody());
    eq(scenarioName(model()['scenario-definitions'][key]), 'records StudentSubscribedToCourse', 'derived');
    eq(scenarioName({ name: 'the happy path', then: { outcome: 'published', events: [] } }), 'the happy path', 'override');
    eq(scenarioName({ then: { outcome: 'rejected', rejection: 'Course is not active' } }),
      'is refused: Course is not active', 'rejected');
  });

  check('changing a rule the command checks is reported as drift', () => {
    const { id, model } = open_(GROUPED);
    const key = store_(id, model(), scenarioBody());

    // A student may now be in at most zero courses, so what published
    // before is refused now.
    const command = lists(model()['command-definitions'].SubscribeStudentToCourse);
    command.conditions.find((c) => c.leftHandSide.property === 'subscriptionCount'
      && c.leftHandSide.alias === 'student').rightHandSide = 0;
    updateDefinition('command-definition', id, 'SubscribeStudentToCourse', command);

    const result = runScenario(model(), model()['scenario-definitions'][key]);
    eq(result.status, 'drifted', 'status');
    eq(result.expected.outcome, 'published', 'expected');
    eq(result.actual.outcome, 'rejected', 'actual');
    eq(result.actual, { outcome: 'rejected', events: [], rejection: 'Student is subscribed to too many courses' },
      'the message it is refused with now, and nothing else');
  });

  // Nothing has happened, so the course rule refuses first; the
  // student's course count holds (no subscriptions yet), and the
  // student's existence would refuse too if it were asked first.
  const refused = () => ({ ...scenarioBody(), given: [] });
  const moveToFront = (model, id, pick) => {
    const command = lists(model()['command-definitions'].SubscribeStudentToCourse);
    const at = command.conditions.findIndex(pick);
    command.conditions.unshift(...command.conditions.splice(at, 1));
    updateDefinition('command-definition', id, 'SubscribeStudentToCourse', command);
  };

  check('moving rules is not drift while the same rule refuses', () => {
    const { id, model } = open_(GROUPED);
    const key = store_(id, model(), refused());
    const before = model()['scenario-definitions'][key].then;
    moveToFront(model, id, (c) => c.leftHandSide.alias === 'student'
      && c.leftHandSide.property === 'subscriptionCount');
    const result = runScenario(model(), model()['scenario-definitions'][key]);
    eq(result.actual.rejection, before.rejection, 'the same rule still refuses');
    eq(result.status, 'current', 'and that is not a change in behaviour');
  });

  check('moving rules so another refuses first is drift', () => {
    const { id, model } = open_(GROUPED);
    const key = store_(id, model(), refused());
    const before = model()['scenario-definitions'][key].then;
    moveToFront(model, id, (c) => c.leftHandSide.alias === 'student'
      && c.leftHandSide.property !== 'subscriptionCount');
    const result = runScenario(model(), model()['scenario-definitions'][key]);
    eq(result.actual.rejection === before.rejection, false, 'a different message refuses now');
    eq(result.status, 'drifted', 'which is what a refusal names, so it drifts');
  });

  check('rules sharing a message are one outcome, whichever of them refuses', () => {
    const { id, model } = open_(GROUPED);
    const key = store_(id, model(), refused());
    eq(model()['scenario-definitions'][key].then.rejection, 'Course is not active', 'the course rule refuses');
    // The student rule now says the same thing, and is moved ahead, so
    // it refuses first – but the outcome is the one the scenario names.
    const command = lists(model()['command-definitions'].SubscribeStudentToCourse);
    command.conditions.find((c) => c.leftHandSide.alias === 'student' && c.predicate === 'isTrue')
      .rejection = 'Course is not active';
    updateDefinition('command-definition', id, 'SubscribeStudentToCourse', command);
    moveToFront(model, id, (c) => c.leftHandSide.alias === 'student' && c.predicate === 'isTrue');
    const run = evaluateCommand(model(), [], 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' });
    eq(run.failedRule.text, 'student.exists isTrue', 'another rule refuses now');
    const result = runScenario(model(), model()['scenario-definitions'][key]);
    eq(result.actual.rejection, 'Course is not active', 'with the same message');
    eq(result.status, 'current', 'so the outcome is the same, whatever that rule read');
    eq(commandRejections(model()['command-definitions'].SubscribeStudentToCourse)
      .find((o) => o.rejection === 'Course is not active').rules.length, 2, 'listed once, with both rules');
  });

  check('a refusal by a rule without a message is not an outcome a scenario can name', () => {
    const { id, model } = open_(GROUPED);
    const command = lists(model()['command-definitions'].SubscribeStudentToCourse);
    delete command.conditions[0].rejection;
    updateDefinition('command-definition', id, 'SubscribeStudentToCourse', command);
    const result = runScenario(model(), { ...refused(), then: { outcome: 'rejected', events: [],
      rejection: 'Course is not active' } });
    eq(result.status, 'broken', 'broken, since the repair is the rule\'s');
    eq(/has no rejection message/.test(result.reason), true, result.reason);
    const run = evaluateCommand(model(), [], 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' });
    eq([run.failedRule.rejection, run.failedRule.text], [null, 'course.status == Existent'],
      'a run still says which rule it was');
    eq(sandbox.modelAdvisories(model()).some((a) => /has no rejection message/.test(a.message)), true, 'and it is advised');
  });

  check('a rejection message is advised where it is missing or malformed', () => {
    const { id, model } = open_(GROUPED);
    const command = lists(model()['command-definitions'].SubscribeStudentToCourse);
    command.conditions[1].rejection = '';
    command.conditions[2].rejection = 'two\nlines';
    updateDefinition('command-definition', id, 'SubscribeStudentToCourse', command);
    const found = sandbox.modelAdvisories(model()).filter((a) => a.name === 'SubscribeStudentToCourse')
      .map((a) => a.message);
    eq(found.some((m) => /rejection message of "student.exists isTrue" is empty/.test(m)), true, 'empty: ' + found);
    eq(found.some((m) => /spans several lines/.test(m)), true, 'several lines');
  });

  check('a scenario never stops you deleting what it tests', () => {
    const { id, model } = open_(GROUPED);
    store_(id, model(), { ...scenarioBody(), command: 'ArchiveCourse',
      when: { arguments: { courseId: 'c1' } } });
    // Nothing but the scenario references the command, and the
    // scenario is not allowed to be the thing that refuses.
    removeDefinition('command-definition', id, 'ArchiveCourse');
    eq('ArchiveCourse' in model()['command-definitions'], false, 'gone');
  });

  check('deleting what a scenario tests leaves it broken, not passing', () => {
    const { id, model } = open_(GROUPED);
    const key = store_(id, model(), { ...scenarioBody(), command: 'ArchiveCourse',
      when: { arguments: { courseId: 'c1' } } });
    removeDefinition('command-definition', id, 'ArchiveCourse');
    const result = runScenario(model(), model()['scenario-definitions'][key]);
    eq(result.status, 'broken', 'status');
    eq(result.actual, null, 'nothing to compare');
  });

  // Since 11.0 a field a Given leaves out is unspecified: the scenario
  // holds until something reads it. A tag is always given.
  check('an event gaining a property breaks the scenarios written before it once it is read, or is a tag', () => {
    const { id, model } = open_(GROUPED);
    const key = store_(id, model(), scenarioBody());
    const event = deepClone(model()['event-definitions'].CourseDefined);
    event.properties.push({ name: 'title', propertyType: 'string', isOptional: false, isList: false });
    updateDefinition('event-definition', id, 'CourseDefined', event);
    eq(runScenario(model(), model()['scenario-definitions'][key]).status, 'current', 'nothing reads it');
    addDefinition('projection-definition', id, 'CourseTitle', { tags: [{ name: 'courseId', tagType: 'CourseId' }], valueType: 'string', isList: false,
      initialValue: null, handlers: [{ event: 'CourseDefined', operation: 'set', value: { eventProperty: 'title' } }] });
    const command = deepClone(model()['command-definitions'].SubscribeStudentToCourse);
    command.steps.unshift({ condition: { leftHandSide: { projection: 'CourseTitle', tags: { courseId: { parameterName: 'courseId' } } },
      predicate: 'isNotEmpty' }, rejection: 'Untitled' });
    updateDefinition('command-definition', id, 'SubscribeStudentToCourse', command);
    const run = runScenario(model(), model()['scenario-definitions'][key]);
    eq([run.status, run.reason], ['broken', 'Reads unspecified field "title" of CourseDefined – the outcome depends on it, so the scenario gives it.'], 'once read');
  });

  check('renaming an event carries the Given and the expected outcome with it', () => {
    const { id, model } = open_(GROUPED);
    const key = store_(id, model(), scenarioBody());
    renameDefinition('event-definition', id, 'StudentSubscribedToCourse', 'StudentEnrolled');
    renameDefinition('event-definition', id, 'CourseDefined', 'CourseOpened');
    const stored = model()['scenario-definitions'][key];
    eq(stored.given[0].event, 'CourseOpened', 'the Given followed');
    eq(stored.then.events[0].type, 'StudentEnrolled', 'the Then followed');
    eq(runScenario(model(), stored).status, 'current', 'still current');
  });

  check('renaming an event property moves the key in every payload', () => {
    const { id, model } = open_(GROUPED);
    const key = store_(id, model(), scenarioBody());
    renameMember('event-definition', id, 'CourseDefined', 'property', 'capacity', 'seats');
    const stored = model()['scenario-definitions'][key];
    eq(stored.given[0].data, { courseId: 'c1', seats: 2 }, 'the Given payload');
    eq(runScenario(model(), stored).status, 'current', 'still current');
  });

  check('renaming a command property moves the key in the When', () => {
    const { id, model } = open_(GROUPED);
    const key = store_(id, model(), scenarioBody());
    renameMember('command-definition', id, 'SubscribeStudentToCourse', 'property', 'studentId', 'enrolleeId');
    const stored = model()['scenario-definitions'][key];
    eq(stored.when.arguments, { courseId: 'c1', enrolleeId: 's1' }, 'the When');
    eq(runScenario(model(), stored).status, 'current', 'still current');
  });

  check('renaming the command it tests carries the scenario', () => {
    const { id, model } = open_(GROUPED);
    const key = store_(id, model(), scenarioBody());
    renameDefinition('command-definition', id, 'SubscribeStudentToCourse', 'EnrolStudent');
    const stored = model()['scenario-definitions'][key];
    eq(stored.command, 'EnrolStudent', 'the reference followed');
    eq(runScenario(model(), stored).status, 'current', 'still current');
  });

  check('renaming a composite field reaches inside the stored values', () => {
    const { id, model } = open_(PRICING);
    const key = store_(id, model(), {
      command: 'OrderProducts',
      given: [
        { event: 'ProductDefined', data: { productId: 'p1', price: 100 } },
      ],
      when: { arguments: { orderId: 'o1', items: [{ productId: 'p1', price: 100 }] } },
    });
    renameMember('custom-type-definition', id, 'Item', 'field', 'price', 'shownPrice');
    const stored = model()['scenario-definitions'][key];
    eq(stored.when.arguments.items, [{ productId: 'p1', shownPrice: 100 }], 'the When');
    eq(stored.then.events[0].data.items, [{ productId: 'p1', shownPrice: 100 }], 'the Then');
    eq(runScenario(model(), stored).status, 'current', 'still current');
  });

  check('a scenario is identified by an id, so it is updated rather than renamed', () => {
    const { id, model } = open_(GROUPED);
    const key = store_(id, model(), scenarioBody());
    try {
      renameDefinition('scenario-definition', id, key, 'SomethingElse');
      throw new Error('did not refuse');
    } catch (error) {
      if (!/generated id/.test(error.message)) throw error;
    }
    const body = { ...model()['scenario-definitions'][key], name: 'the happy path' };
    updateDefinition('scenario-definition', id, key, body);
    eq(scenarioName(model()['scenario-definitions'][key]), 'the happy path', 'renamed by update');
  });

  check('a payload with a property the event does not have is stored, not refused', () => {
    // The lenient regime: an invented payload property is inert – the
    // folds never read it – so storing it beats refusing the scenario.
    const { id, model } = open_(GROUPED);
    const body = scenarioBody();
    body.then = deriveThen(model(), body);
    body.given[0].data.colour = 'blue';
    const key = generateId();
    addDefinition('scenario-definition', id, key, body);
    const stored = model()['scenario-definitions'][key];
    eq(stored.given[0].data.colour, 'blue', 'kept as written');
    eq(runScenario(model(), stored).status, 'current', 'and ignored by the run');
  });

  check('duplicating a scenario is a plain copy under a new id', () => {
    const { id, model } = open_(GROUPED);
    const key = store_(id, model(), scenarioBody());
    const original = model()['scenario-definitions'][key];
    const copyKey = generateId();
    addDefinition('scenario-definition', id, copyKey, deepClone(original));
    eq(copyKey === key, false, 'a fresh id');
    eq(model()['scenario-definitions'][copyKey], original, 'same body');
    eq(Object.keys(model()['scenario-definitions']), [key, copyKey], 'appended after the original');
  });

  check('reordering carries the swap through to how scenarios list', () => {
    const { id, model } = open_(GROUPED);
    const first = store_(id, model(), scenarioBody());
    const second = store_(id, model(), { ...scenarioBody(), command: 'ArchiveCourse',
      when: { arguments: { courseId: 'c1' } } });
    eq(Object.keys(model()['scenario-definitions']), [first, second], 'as written');
    reorderDefinitions('scenario-definition', id, [second, first]);
    eq(Object.keys(model()['scenario-definitions']), [second, first], 'swapped');
  });

  check('reordering refuses an order that drops or invents a member', () => {
    const { id, model } = open_(GROUPED);
    const key = store_(id, model(), scenarioBody());
    try {
      reorderDefinitions('scenario-definition', id, [key, generateId()]);
      throw new Error('did not refuse');
    } catch (error) {
      if (!/name every one of them, exactly once/.test(error.message)) throw error;
    }
  });
}


// ---------------------------------------------------------------
// 11. What a command reports having read.
//
// A binding reports the properties the decision depended on, so the
// report has to be taken after the conditions have run – described
// before them it would say a command read nothing, which is what the
// sandbox showed when it did.
// ---------------------------------------------------------------
{
  const model = build(GROUPED);

  check('a published command reports what its conditions consulted', () => {
    const log = [];
    drive(model, log, 'DefineCourse', { courseId: 'c1', capacity: 2 });
    drive(model, log, 'RegisterStudent', { studentId: 's1' });
    const result = evaluateCommand(model, log, 'SubscribeStudentToCourse',
      { courseId: 'c1', studentId: 's1' });
    eq(result.outcome, 'published', 'outcome');
    eq(Object.keys(result.reads).sort(), ['course', 'student'], 'aliases');
    eq(Object.keys(result.reads.course.instances[0].properties).sort(),
      ['capacity', 'status', 'subscribedStudentIds', 'subscriptionCount'], 'course properties');
    eq(result.reads.course.instances[0].properties.capacity, 2, 'a value it read');
    eq(result.reads.student.instances[0].id, 's1', 'the student it bound');
  });

  check('a refused command reports what it had read when it refused', () => {
    const result = evaluateCommand(model, [], 'SubscribeStudentToCourse',
      { courseId: 'c1', studentId: 's1' });
    eq(result.outcome, 'rejected', 'outcome');
    // It stopped at the first rule, so only what that rule needed is
    // reported – not every property the command could have read.
    eq(Object.keys(result.reads.course.instances[0].properties), ['status'], 'only what it got to');
    eq(result.reads.course.instances[0].properties.status, 'NonExistent', 'the value that refused it');
  });

  check('a projection binding reports the value it issued', () => {
    const seq = build(SEQUENCE);
    const result = evaluateCommand(seq, [], 'DefineCourse', { capacity: 3 });
    eq(result.reads.courseNumbering, {
      // The arguments ride along with the value: a partition is half of
      // what a read was, and a reader following it needs both.
      kind: 'projection', projection: 'CourseNumbering', tags: [], arguments: {}, value: 'c1',
    }, 'the numbering');
  });
}

// ---------------------------------------------------------------
// 12. A group with an integer tag: tagging and successor, end to end.
// ---------------------------------------------------------------
{
  const { id, model } = openBlank();

  sandbox.createGroup(id, 'Widget', { name: 'widgetId', tagType: 'WidgetId' });
  updateDefinition('custom-type-definition', id, 'WidgetId', { schema: { type: 'integer' }, isTag: true });
  addTaggedEvent(id, 'WidgetDefined', {
    properties: [{ name: 'widgetId', propertyType: 'WidgetId', isOptional: false, isList: false }],
  });
  addDefinition('projection-definition', id, 'Widget.defined', {
    valueType: 'boolean',
    isList: false,
    initialValue: false,
    handlers: [{ event: 'WidgetDefined', operation: 'set', value: true }],
  });
  addDefinition('projection-definition', id, 'WidgetNumbering', {
    tags: [],
    valueType: 'WidgetId',
    isList: false,
    initialValue: 1,
    handlers: [{ event: 'WidgetDefined', operation: 'set', value: { successor: { eventProperty: 'widgetId' } } }],
  });
  addDefinition('command-definition', id, 'DefineWidget', {
    properties: [],
    boundary: [{ alias: 'widgetNumbering', projection: 'WidgetNumbering', arguments: {} }],
    conditions: [],
    publishes: [{ name: 'WidgetDefined', parameters: { widgetId: { alias: 'widgetNumbering' } } }],
  });

  check('an integer identifier tags and numbers correctly, end to end', () => {
    const log = [];
    eq(foldProjection(model(), log, 'WidgetNumbering', {}), 1, 'before anything');
    drive(model(), log, 'DefineWidget', {});
    eq(log[0].data.widgetId, 1, 'first id is a number');
    eq(tagsOfEvent(model(), 'WidgetDefined', { widgetId: 1 }), ['WidgetId:1'], 'tag');
    eq(foldMember(model(), log, 'Widget', 'defined', 1), true, 'the grouped projection, by its integer tag');
    drive(model(), log, 'DefineWidget', {});
    eq(foldProjection(model(), log, 'WidgetNumbering', {}), 3, 'numbering advances by successor');
  });
}

// ---------------------------------------------------------------
// 13 & 14. Composite identifiers: union-of-component tags, and a tag
// type shared across two composite ids.
//
// `CourseId` and `InvoiceId` each compose a shared `TenantTag` with a
// component of their own (`CourseNumber`, `InvoiceSeriesId`). Tag
// derivation looks *through* the composite: the tags are the union of
// the components' own tags, never renamespaced under
// `CourseId`/`InvoiceId` – and because both compose in the very same
// `TenantTag`, their events end up sharing that one tag.
// ---------------------------------------------------------------
{
  const { id, model } = openBlank();

  addDefinition('custom-type-definition', id, 'TenantTag', { schema: { type: 'string' }, isTag: true });
  addDefinition('custom-type-definition', id, 'CourseNumber', { schema: { type: 'string' }, isTag: true });
  addDefinition('custom-type-definition', id, 'InvoiceSeriesId', { schema: { type: 'string' }, isTag: true });
  addDefinition('custom-type-definition', id, 'CourseId', {
    properties: [
      { name: 'tenant', propertyType: 'TenantTag' },
      { name: 'number', propertyType: 'CourseNumber' },
    ],
  });
  addDefinition('custom-type-definition', id, 'InvoiceId', {
    properties: [
      { name: 'tenant', propertyType: 'TenantTag' },
      { name: 'series', propertyType: 'InvoiceSeriesId' },
    ],
  });
  addTaggedEvent(id, 'CourseDefined', {
    properties: [{ name: 'courseId', propertyType: 'CourseId', isOptional: false, isList: false }],
  });
  addTaggedEvent(id, 'InvoiceRaised', {
    properties: [{ name: 'invoiceId', propertyType: 'InvoiceId', isOptional: false, isList: false }],
  });

  check('a composite identifier tags as the union of its components, not renamespaced', () => {
    eq(
      tagsOfEvent(model(), 'CourseDefined', { courseId: { tenant: 't1', number: 'c1' } }),
      ['TenantTag:t1', 'CourseNumber:c1'],
      'tags are the bare component tags, never "CourseId.tenant:..." or similar'
    );
  });

  check('two composite identifiers sharing a tag-type component share its tag', () => {
    const courseTags = tagsOfEvent(model(), 'CourseDefined', { courseId: { tenant: 't1', number: 'c1' } });
    const invoiceTags = tagsOfEvent(model(), 'InvoiceRaised', { invoiceId: { tenant: 't1', series: 'i1' } });
    eq(courseTags.includes('TenantTag:t1'), true, 'course carries the shared tag');
    eq(invoiceTags.includes('TenantTag:t1'), true, 'invoice carries the same shared tag');
    eq(invoiceTags, ['TenantTag:t1', 'InvoiceSeriesId:i1'], 'invoice tags, its own component included');
  });

  check('a successor over a composite saves, and the advisory says why it cannot work', () => {
    addDefinition('projection-definition', id, 'LastCourseId', {
      parameters: [],
      valueType: 'CourseId',
      isList: false,
      initialValue: null,
      handlers: [{ event: 'CourseDefined', operation: 'set', value: { successor: { eventProperty: 'courseId' } } }],
    });
    const flagged = sandbox.modelAdvisories(model())
      .filter((a) => a.name === 'LastCourseId');
    eq(flagged.length, 1, 'one advisory on the projection');
    eq(/which is a composite/.test(flagged[0].message), true, 'the old refusal, now advice');
  });
}

// ---------------------------------------------------------------
// 15. Successor on a composite value is a broken evaluation, not a
// silent fallthrough to the generic "no successor" message.
// ---------------------------------------------------------------
{
  check('evSuccessor on a composite (object) value fails with a specific message', () => {
    try {
      evSuccessor({ tenant: 't1', number: 'c1' });
      throw new Error('did not fail');
    } catch (error) {
      if (error.name !== 'EvaluationError') throw error;
      if (!/composite identifier has no successor/.test(error.message)) {
        throw new Error(`wrong message: ${error.message}`);
      }
    }
  });
}

// ---------------------------------------------------------------
// 16. Renaming a tag type, and what an emission may copy.
// ---------------------------------------------------------------
{
  check('renaming a standalone tag-marked custom type cascades like any other', () => {
    const { id, model } = openBlank();
    addDefinition('custom-type-definition', id, 'CourseNumber', { schema: { type: 'string' }, isTag: true });
    addTaggedEvent(id, 'CourseNumberIssued', {
      properties: [{ name: 'number', propertyType: 'CourseNumber', isOptional: false, isList: false }],
    });
    renameDefinition('custom-type-definition', id, 'CourseNumber', 'CourseRef');
    eq('CourseRef' in model()['custom-type-definitions'], true, 'renamed');
    eq('CourseNumber' in model()['custom-type-definitions'], false, 'old name gone');
    eq(model()['event-definitions'].CourseNumberIssued.properties[0].propertyType, 'CourseRef',
      'the reference followed the rename');
    eq(tagsOfEvent(model(), 'CourseNumberIssued', { number: 'c1' }), ['CourseRef:c1'], 'tag follows too');
  });

  check('an emission copying a differently typed value into an event field is an advisory', () => {
    const { id, model } = openBlank();
    addDefinition('custom-type-definition', id, 'ProductId', { schema: { type: 'string' }, isTag: true });
    addDefinition('custom-type-definition', id, 'Money', { schema: { type: 'number' } });
    const fields = (price) => [
      { name: 'productId', propertyType: 'ProductId' }, { name: price, propertyType: 'Money' },
    ];
    addDefinition('custom-type-definition', id, 'CartLine', { properties: fields('displayedPrice') });
    addDefinition('custom-type-definition', id, 'Item', { properties: fields('price') });
    addTaggedEvent(id, 'ProductsOrdered', {
      properties: [{ name: 'items', propertyType: 'Item', isOptional: false, isList: true }],
    });
    const command = (propertyType) => ({
      properties: [{ name: 'items', propertyType, isOptional: false, isList: true }],
      boundary: [], conditions: [],
      publishes: [{ name: 'ProductsOrdered', parameters: { items: { parameterName: 'items' } } }],
    });
    addDefinition('command-definition', id, 'OrderProducts', command('CartLine'));
    eq(sandbox.modelAdvisories(model()).some(
      (a) => a.name === 'OrderProducts' && /ProductsOrdered\.items" is declared Item\[\].*CartLine\[\]/.test(a.message)
    ), true, 'the mismatch is reported, not refused');
    updateDefinition('command-definition', id, 'OrderProducts', command('Item'));
    eq(sandbox.modelAdvisories(model()).filter((a) => a.name === 'OrderProducts'), [], 'matching types are clean');
  });
}

// ---------------------------------------------------------------
// 17. A read's tag is rendered through its tag type's own `tagSchema`,
// which need not use `:` at all. A read that spelled the tag
// `Type:value` verbatim would silently match nothing once a
// `tagSchema` diverges from the default.
// ---------------------------------------------------------------
{
  const { id, model } = openBlank();

  addDefinition('custom-type-definition', id, 'RegionCode', {
    schema: { type: 'string' }, isTag: true, tagSchema: '{type}={value}',
  });
  addTaggedEvent(id, 'RegionOpened', {
    properties: [{ name: 'regionCode', propertyType: 'RegionCode', isOptional: false, isList: false }],
  });
  addDefinition('command-definition', id, 'OpenRegion', {
    properties: [{ name: 'regionCode', propertyType: 'RegionCode', isOptional: false, isList: false }],
    boundary: [], conditions: [],
    publishes: [{ name: 'RegionOpened', parameters: { regionCode: { parameterName: 'regionCode' } } }],
  });
  addDefinition('projection-definition', id, 'OpenRegionCount', {
    tags: [{ name: 'regionCode', tagType: 'RegionCode' }],
    valueType: 'integer',
    isList: false,
    initialValue: 0,
    handlers: [{ event: 'RegionOpened', operation: 'increment', value: 1 }],
  });
  addDefinition('projection-definition', id, 'OpenRegionTotal', {
    tags: [],
    valueType: 'integer',
    isList: false,
    initialValue: 0,
    handlers: [{ event: 'RegionOpened', operation: 'increment', value: 1 }],
  });

  check('a read\'s tag resolves through a non-default tagSchema', () => {
    const log = [];
    drive(model(), log, 'OpenRegion', { regionCode: 'eu' });
    drive(model(), log, 'OpenRegion', { regionCode: 'us' });
    const eu = { tags: { regionCode: 'eu' } };
    eq(sandbox.projectionQueryTags(model(), 'OpenRegionCount', eu), ['RegionCode=eu'], 'rendered through "="');
    eq(foldProjection(model(), log, 'OpenRegionCount', eu), 1,
      'matched through RegionCode\'s "=" tagSchema, not a hardcoded "RegionCode:eu"');
    eq(foldProjection(model(), log, 'OpenRegionCount', { tags: { regionCode: 'us' } }), 1,
      'us counted separately');
    eq(foldProjection(model(), log, 'OpenRegionTotal', {}), 2, 'and untagged, every region');
  });
}

// ---------------------------------------------------------------
// Sharing: export to the schema shape, and the import synthesizer that
// rebuilds a model from it.
// ---------------------------------------------------------------
{
  // Dynamic Product Price (simple): `Item`, a composite custom type,
  // names `ProductId`, a tag type declared before it.
  const original = build(PRICING);
  const envelope = buildShareEnvelope(original, []);
  const { modelId: importedId } = importModelFromEnvelope(envelope);
  const imported = sandbox.projectState()[importedId];

  check('a model with a composite type naming a tag type round-trips', () => {
    eq(definitionsToSchema(imported), definitionsToSchema(original), 'the reconstructed model');
  });

  check('the imported model is independently valid – its own commands still run', () => {
    const log = [];
    drive(imported, log, 'DefineProduct', { productId: 'p1', price: 500 });
    eq(foldProjection(imported, log, 'ProductCurrentPrice', { tags: { productId: 'p1' } }), 500,
      'the price DefineProduct set');
  });
}

{
  // A projection inside a group goes out and comes back inside it, and
  // still folds through the group's tag.
  const original = openCounter().model();
  const { modelId: importedId } = importModelFromEnvelope(buildShareEnvelope(original, []));
  const imported = sandbox.projectState()[importedId];

  check('a model with a grouped projection round-trips', () => {
    eq(definitionsToSchema(imported), definitionsToSchema(original), 'the reconstructed model');
  });

  check('the imported grouped projection still folds', () => {
    const log = [];
    drive(imported, log, 'Tick', { counterId: 'x1' });
    eq(foldMember(imported, log, 'Counter', 'total', 'x1'), 1, 'one tick folded');
  });
}

{
  // Opening a link twice finds the model the first opening made – which
  // only works if an imported model shares exactly what it was imported
  // from, for every shipped model.
  const envelopes = [0, 1, 2, 3, 4].map((index) => buildShareEnvelope(build(index), []));
  envelopes.push(buildShareEnvelope(build(GROUPED), []));
  const imported = envelopes.map((envelope) => importModelFromEnvelope(envelope).modelId);

  check('an imported model is found again by the envelope it came from', () => {
    envelopes.forEach((envelope, i) => {
      const shared = JSON.parse(JSON.stringify(envelope));
      eq(JSON.stringify(buildShareEnvelope(sandbox.projectState()[imported[i]], [])), JSON.stringify(shared), `model ${i} exports what it imported`);
      eq(modelMatchingEnvelope(shared) !== null, true, `model ${i} is matched`);
    });
  });

  check('an edited copy, or a link carrying a sandbox session, is not matched', () => {
    const edited = JSON.parse(JSON.stringify(envelopes[PRICING]));
    edited.name += ' (edited)';
    eq(modelMatchingEnvelope(edited), null, 'a renamed envelope');
    const withSteps = { ...JSON.parse(JSON.stringify(envelopes[PRICING])), sandbox: { steps: [{ command: 'DefineProduct', args: {} }] } };
    eq(modelMatchingEnvelope(withSteps), null, 'an envelope with sandbox steps');
  });
}

{
  // Scenarios are the one kind identified by a generated id rather than
  // a name, so they are the only kind whose identity a round trip could
  // quietly change. It does not: the exported id is what comes back, so
  // a model that goes out and comes in is the same model and a
  // re-import can be diffed against what was sent.
  const { id, model } = openBlank();
  addTaggedEvent(id, 'ThingHappened', { properties: [] });
  addDefinition('command-definition', id, 'DoThing', {
    properties: [], boundary: [], conditions: [],
    publishes: [{ name: 'ThingHappened', parameters: {} }],
  });
  const body = { command: 'DoThing', given: [], when: { arguments: {} } };
  body.then = deriveThen(model(), body);
  const originalScenarioId = generateId();
  addDefinition('scenario-definition', id, originalScenarioId, body);

  const envelope = buildShareEnvelope(model(), []);
  const { modelId: importedId } = importModelFromEnvelope(envelope);
  const imported = sandbox.projectState()[importedId];
  const importedScenarioIds = Object.keys(imported['scenario-definitions']);

  check('an imported scenario keeps both its content and its id', () => {
    eq(importedScenarioIds.length, 1, 'exactly one scenario carried over');
    eq(importedScenarioIds[0], originalScenarioId, 'the exported id, not a fresh one');
    eq(imported['scenario-definitions'][importedScenarioIds[0]].command, 'DoThing', 'the scenario body itself');
  });
}

{
  const envelope = buildShareEnvelope(build(SIMPLE), []);

  check('a structurally-broken definition is skipped; the rest of the file loads', () => {
    const bad = deepClone(envelope);
    bad.eventDefinitions.push({ name: 'Broken', properties: 42 });
    const { modelId, skipped } = importModelFromEnvelope(bad);
    eq(skipped.length, 1, 'exactly the one that is not a definition at all');
    eq(skipped[0].kind, 'event-definition', 'named by kind');
    eq(skipped[0].name, 'Broken', 'and by name');
    eq(/must be a list/.test(skipped[0].reason), true, 'with the structural reason');
    const imported = sandbox.projectState()[modelId];
    eq('CourseDefined' in imported['event-definitions'], true, 'the sound one loaded');
    eq('Broken' in imported['event-definitions'], false, 'the broken one did not');
  });
}

// ---------------------------------------------------------------
// `equalsAny` – membership over a literal list. One scalar against
// the listed values, `negate` for "is not one of"; the list is the
// one operand position that is an array.
// ---------------------------------------------------------------
{
  const { id, model } = openBlank('Membership');
  addTaggedEvent(id, 'Filed', { properties: [] });
  addDefinition('command-definition', id, 'File', {
    properties: [{ name: 'status', propertyType: 'string', isOptional: true, isList: false }],
    boundary: [],
    conditions: [{
      leftHandSide: { parameterName: 'status' },
      predicate: 'equalsAny',
      rightHandSide: ['Draft', 'Submitted'],
    }],
    publishes: [{ name: 'Filed', parameters: {} }],
  });
  const membership = (rightHandSide, negate) => [{
    leftHandSide: { parameterName: 'status' },
    predicate: 'equalsAny',
    rightHandSide,
    ...(negate ? { negate: true } : {}),
  }];
  const outcomeWith = (conditions, args) => {
    const body = lists(model()['command-definitions'].File);
    body.conditions = conditions;
    updateDefinition('command-definition', id, 'File', body);
    return evaluateCommand(model(), [], 'File', args);
  };

  check('equalsAny holds exactly when the value is listed', () => {
    eq(evaluateCommand(model(), [], 'File', { status: 'Draft' }).outcome, 'published', 'a listed value');
    const refused = evaluateCommand(model(), [], 'File', { status: 'Archived' });
    eq(refused.outcome, 'rejected', 'an unlisted one');
    eq(refused.failedRule.text, 'status equalsAny ["Draft", "Submitted"]', 'named in the rule');
  });

  check('negate reads as "is not one of"', () => {
    eq(outcomeWith(membership(['Draft', 'Submitted'], true), { status: 'Archived' }).outcome,
      'published', 'unlisted passes');
    eq(outcomeWith(membership(['Draft', 'Submitted'], true), { status: 'Draft' }).outcome,
      'rejected', 'listed is refused');
  });

  check('membership is repeated equality, so null is simply not a member', () => {
    eq(outcomeWith(membership(['Draft', 'Submitted']), {}).outcome, 'rejected',
      'an unset optional matches nothing');
    eq(outcomeWith(membership(['Draft', 'Submitted'], true), {}).outcome, 'published',
      'and so passes the negation');
  });

  check('an empty list holds for nothing – negated, for everything', () => {
    eq(outcomeWith(membership([]), { status: 'Draft' }).outcome, 'rejected', 'one of nothing');
    eq(outcomeWith(membership([], true), { status: 'Draft' }).outcome, 'published', 'not one of nothing');
  });

  check('enum-member entries unwrap like every other spelling of a member', () => {
    eq(outcomeWith(membership([{ enumMember: 'Draft' }]), { status: 'Draft' }).outcome,
      'published', 'the reference matches the value it names');
  });

  check('the defects an equalsAny list can carry are advisories, not refusals', () => {
    const flagged = (conditions, pattern) => {
      const body = lists(model()['command-definitions'].File);
      body.conditions = conditions;
      updateDefinition('command-definition', id, 'File', body);
      eq(sandbox.modelAdvisories(model()).some(
        (a) => a.name === 'File' && pattern.test(a.message)), true, String(pattern));
    };
    flagged(membership([]), /lists no values/);
    flagged(membership(['Draft', null]), /lists null/);
    flagged(membership([{ parameterName: 'status' }]), /literals or enum members/);
    flagged([{ leftHandSide: { parameterName: 'status' }, predicate: 'equals', rightHandSide: ['Draft'] }],
      /only "equalsAny" reads/);
    flagged(membership('Draft'), /against a literal list\s+of values/);
  });
}

// A listed enum member is checked against the enum the left-hand side
// resolves to, and renaming that member rewrites the entries – the same
// promises the single-value comparison already keeps.
{
  const { id, model } = open_(GROUPED);
  const guardArchiveWith = (rightHandSide) => {
    const body = lists(model()['command-definitions'].ArchiveCourse);
    body.conditions = [{
      leftHandSide: { alias: 'course', property: 'status' },
      predicate: 'equalsAny',
      rightHandSide,
    }];
    updateDefinition('command-definition', id, 'ArchiveCourse', body);
  };

  check('a listed member the enum does not hold is flagged', () => {
    guardArchiveWith([{ enumMember: 'Existent' }, { enumMember: 'Retired' }]);
    eq(sandbox.modelAdvisories(model()).some(
      (a) => a.name === 'ArchiveCourse' && /"Retired" is not a member of CourseStatus/.test(a.message)
    ), true, 'the dangling entry is named');
  });

  check('renaming an enum member rewrites the references inside a list', () => {
    guardArchiveWith([{ enumMember: 'Existent' }, { enumMember: 'Archived' }]);
    renameMember('custom-type-definition', id, 'CourseStatus', 'member', 'Existent', 'Active');
    eq(lists(model()['command-definitions'].ArchiveCourse).conditions[0].rightHandSide,
      [{ enumMember: 'Active' }, { enumMember: 'Archived' }], 'the listed entry repointed');
  });
}

check('an import missing the definition arrays is refused, not silently accepted', () => {
  let threw = false;
  try { importModelFromEnvelope({ name: 'Bad' }); } catch (error) { threw = !!error; }
  eq(threw, true, 'an envelope with nothing but a name');
});

// The two markers on the wire format, and the ladder an importer walks
// down them: both must be there, the major must match, and a newer
// minor is read rather than refused – the one rung that lets the format
// grow without every older playground rejecting the result.
{
  const { model } = openBlank('Marked');
  const good = buildShareEnvelope(model(), []);
  const refuses = (envelope, label) => {
    let threw = false;
    try { importModelFromEnvelope(envelope); } catch (error) { threw = !!error; }
    eq(threw, true, label);
  };

  // Both spelled out rather than read back from the constants they came
  // from: these two strings are the published contract, and a test that
  // derived them from the source could not notice one of them changing.
  check('an export carries both markers', () => {
    eq(good.$schema, 'https://dcb.events/schemas/model/v11.json', '$schema');
    eq(/^11\.\d+$/.test(good.dcbModelVersion), true, 'dcbModelVersion is an 11.x');
  });

  check('the definition arrays sit at the top level, under no wrapper', () => {
    eq(good.context, undefined, 'no `context` wrapper');
    eq(good.model, undefined, 'no `model` wrapper either');
    eq(Array.isArray(good.eventDefinitions), true, 'eventDefinitions is a top-level list');
    eq(Array.isArray(good.commandDefinitions), true, 'commandDefinitions is a top-level list');
  });

  check('an import missing a required definition kind is refused', () => {
    refuses({ ...good, eventDefinitions: undefined }, 'no eventDefinitions');
    refuses({ ...good, groupDefinitions: undefined }, 'no groupDefinitions');
    const legacy = { ...good, dcbModelVersion: '10.0', groupDefinitions: undefined };
    refuses(legacy, 'a 10.x document without entityDefinitions');
    eq(typeof importModelFromEnvelope({ ...legacy, entityDefinitions: [] }).modelId, 'string',
      'and with them, it reads');
    refuses({ ...good, commandDefinitions: 'nope' }, 'commandDefinitions not a list');
  });

  check('an import without either marker is refused', () => {
    refuses({ ...good, $schema: undefined }, 'no $schema');
    refuses({ ...good, dcbModelVersion: undefined }, 'no dcbModelVersion');
    refuses({ ...good, dcbModelVersion: 'v1' }, 'an unparseable version');
  });

  check('an import from an unknown major is refused', () => {
    refuses({ ...good, dcbModelVersion: '12.0' }, 'a newer major');
    // 7.x tagged events by property type; read here, it would carry none.
    refuses({ ...good, dcbModelVersion: '7.0' }, 'the last major with implied tags');
    // 6.x has no rejection messages, and none can be invented for it.
    refuses({ ...good, dcbModelVersion: '6.1' }, 'the last major before messages');
    // 2.x is where a projection scenario read several projections under
    // aliases – readable as JSON, and misread as a model.
    refuses({ ...good, dcbModelVersion: '2.0' }, 'the last unreadable major');
    refuses({ ...good, dcbModelVersion: '1.0' }, 'and the one before that');
  });

  // 9.0 added computing derived projections and changed nothing an 8.x
  // document says; 10.0 moved a script's arguments, which 11.0 refuses
  // along with the script; 11.0 replaced entities, which an import lifts
  // into groups.
  // So 8.x to 10.x read whole – and with nothing to warn about.
  check('an 8.x, 9.x and 10.x import still read', () => {
    for (const major of [8, 9, 10]) {
      const older = { ...good, $schema: `https://dcb.events/schemas/model/v${major}.json`, dcbModelVersion: `${major}.0`,
        groupDefinitions: undefined, entityDefinitions: [] };
      eq(typeof importModelFromEnvelope(older).modelId, 'string', `${major}.x imported`);
      eq(envelopeVersionWarning(older), '', `${major}.x: nothing dropped`);
    }
  });

  check('$schema is required but never read, so a repointed one still imports', () => {
    const local = { ...good, $schema: './dcb-model.schema.json' };
    eq(typeof importModelFromEnvelope(local).modelId, 'string', 'imported anyway');
  });

  check('a newer minor imports, and says what it is dropping', () => {
    const newer = { ...good, dcbModelVersion: '11.99' };
    eq(typeof importModelFromEnvelope(newer).modelId, 'string', 'imported');
    eq(envelopeVersionWarning(newer).length > 0, true, 'warned');
    eq(envelopeVersionWarning(good), '', 'nothing to warn about at the current version');
  });

  check('an import with no name is refused rather than named for the user', () => {
    refuses({ ...good, name: undefined }, 'no name');
    refuses({ ...good, name: '' }, 'an empty name');
  });
}

// ---------------------------------------------------------------
// 18. One kind of fold.
//
// A grouped projection is an ordinary projection that its group owns:
// read through a group alias, in place by its qualified name, or bound
// by it, it is the same fold – and what is true of a top-level one is
// true of it.
// ---------------------------------------------------------------
{
  // The write goes through and the defect is reported instead: `fn`
  // performs the edit and returns the model accessor, and the check is
  // that `name` now carries an advisory saying `pattern`.
  const advises = (name, pattern, what, fn) => check(what, () => {
    const model = fn();
    const flagged = sandbox.modelAdvisories(model())
      .filter((a) => a.name === name && pattern.test(a.message));
    if (!flagged.length) {
      const all = sandbox.modelAdvisories(model()).map((a) => `${a.name}: ${a.message}`);
      throw new Error(`no advisory ${pattern} on ${name}; got ${JSON.stringify(all)}`);
    }
  });

  check('a member read and a read in place of the same projection agree', () => {
    const model = build(GROUPED);
    const log = [];
    drive(model, log, 'DefineCourse', { courseId: 'c1', capacity: 7 });
    eq(foldMember(model, log, 'Course', 'capacity', 'c1'), 7, 'by the group\'s tag');
    const body = lists(model['command-definitions'].ChangeCourseCapacity);
    body.conditions = [{ leftHandSide: { projection: 'Course.capacity', tags: { courseId: { parameterName: 'courseId' } } },
      predicate: 'equals', rightHandSide: 7, rejection: 'Not seven' }];
    body.boundary = [];
    model['command-definitions'].ChangeCourseCapacity = unlists('command-definition', body);
    eq(evaluateCommand(model, log, 'ChangeCourseCapacity', { courseId: 'c1', newCapacity: 3 }).outcome,
      'published', 'Course(courseId).capacity, in place');
  });

  check('deleting a grouped projection leaves its reads advisory-flagged, not refused', () => {
    const { id, model } = open_(GROUPED);
    removeDefinition('projection-definition', id, 'Course.capacity');
    eq(model()['group-definitions'].Course.projections.some((p) => p.name === 'capacity'), false, 'removed');
    eq(sandbox.modelAdvisories(model()).some(
      (a) => a.name === 'SubscribeStudentToCourse' && /Course has no projection "capacity"/.test(a.message)
    ), true, 'the command reports its dangling read');
  });

  check('renaming a grouped projection moves every read of it', () => {
    const { id, model } = open_(GROUPED);
    renameDefinition('projection-definition', id, 'Course.capacity', 'seats');
    const rule = lists(model()['command-definitions'].SubscribeStudentToCourse).conditions
      .find((c) => c.rejection === 'Course is full');
    eq(rule.rightHandSide, { alias: 'course', property: 'seats' }, 'the member read followed');
    const log = [];
    drive(model(), log, 'DefineCourse', { courseId: 'c1', capacity: 4 });
    eq(foldMember(model(), log, 'Course', 'seats', 'c1'), 4, 'still folds');
    eq(sandbox.modelAdvisories(model()), [], 'and nothing dangles');
  });

  advises('Course', /Course\.capacity declares tags of its own/,
    'a grouped projection declaring tags of its own saves, with an advisory', () => {
      const { id, model } = open_(GROUPED);
      const group = deepClone(model()['group-definitions'].Course);
      group.projections.find((p) => p.name === 'capacity').tags = [{ name: 'studentId', tagType: 'StudentId' }];
      updateDefinition('group-definition', id, 'Course', group);
      return model;
    });

  advises('CourseCapacity', /is tagged by StudentId, but "CourseDefined", which it handles, is tagged by no StudentId/,
    'a projection tagged by what its events do not carry saves, with an advisory', () => {
      const { id, model } = open_(SIMPLE);
      const body = {
        ...deepClone(model()['projection-definitions'].CourseCapacity),
        tags: [{ name: 'studentId', tagType: 'StudentId' }],
      };
      updateDefinition('projection-definition', id, 'CourseCapacity', body);
      return model;
    });

  check('a grouped projection is scoped by the instance', () => {
    const { model } = openCounter();
    const log = [
      { type: 'Ticked', data: { counterId: 'x1' } },
      { type: 'Ticked', data: { counterId: 'x2' } },
      { type: 'Ticked', data: { counterId: 'x1' } },
    ];
    eq(foldMember(model(), log, 'Counter', 'total', 'x1'), 2, 'x1 counted its own');
    eq(foldMember(model(), log, 'Counter', 'total', 'x2'), 1, 'x2 counted its own');
  });

}

// ---------------------------------------------------------------
// 19. Initial values: typed, and `null` is one of them.
// ---------------------------------------------------------------
{
  const { id, model } = openBlank();
  addDefinition('custom-type-definition', id, 'Colour', {
    schema: { type: 'string', enum: ['Red', 'Green'] },
  });
  addDefinition('custom-type-definition', id, 'Slot', { schema: { type: 'string' } });
  addTaggedEvent(id, 'Nudged', { properties: [] });

  const add = (name, body) => addDefinition('projection-definition', id, name, {
    tags: [], isList: false, handlers: [], ...body,
  });
  // A mistyped initial value saves and comes back as an advisory on
  // the projection – this returns that advisory's message, or null
  // when the add produced a clean definition.
  const advisoryOf = (body) => {
    const name = 'Attempt' + Math.random().toString(36).slice(2, 8).replace(/[0-9]/g, 'x');
    add(name, body);
    const found = sandbox.modelAdvisories(model()).find((a) => a.name === name);
    return found ? found.message : null;
  };

  check('null is a legal initial value of every type', () => {
    add('NoNumberYet', { valueType: 'integer', initialValue: null });
    add('NoTextYet', { valueType: 'string', initialValue: null });
    add('NoFlagYet', { valueType: 'boolean', initialValue: null });
    add('NoColourYet', { valueType: 'Colour', initialValue: null });
    eq(model()['projection-definitions'].NoNumberYet.initialValue, null, 'stored as null');
  });

  check('null and the empty string are different stored values', () => {
    add('EmptyText', { valueType: 'string', initialValue: '' });
    const stored = model()['projection-definitions'];
    eq(stored.NoTextYet.initialValue, null, 'no value yet');
    eq(stored.EmptyText.initialValue, '', 'an empty string');
    eq(stored.NoTextYet.initialValue === stored.EmptyText.initialValue, false, 'never conflated');
  });

  check('a list may start non-empty, with typed elements', () => {
    add('Reserved', { valueType: 'Slot', isList: true, initialValue: ['a', 'b'] });
    eq(model()['projection-definitions'].Reserved.initialValue, ['a', 'b'], 'kept whole');
    eq(foldProjection(model(), [], 'Reserved', {}), ['a', 'b'], 'and folds to it');
  });

  check('a mistyped initial value saves, and the advisory names the mismatch', () => {
    eq(/is not a integer/.test(advisoryOf({ valueType: 'integer', initialValue: 'lots' })), true, 'text for an integer');
    eq(/is not a boolean/.test(advisoryOf({ valueType: 'boolean', initialValue: 1 })), true, 'a number for a boolean');
    eq(/not a literal/.test(advisoryOf({ valueType: 'Slot', isList: true, initialValue: ['a', null] })), true,
      'null inside a list');
    eq(/is a list/.test(advisoryOf({ valueType: 'Slot', initialValue: ['a'] })), true, 'a list for a single value');
    eq(/its initial value is one/.test(advisoryOf({ valueType: 'Slot', isList: true, initialValue: 'a' })), true,
      'a single value for a list');
    eq(/not a member of Colour/.test(advisoryOf({ valueType: 'Colour', initialValue: { enumMember: 'Blue' } })), true,
      'an enum member that does not exist');
    eq(/is an enum/.test(advisoryOf({ valueType: 'Colour', initialValue: 'Red' })), true,
      'a bare literal where a member reference belongs');
  });

  check('a list of members starts as plain members, the way a handler builds one', () => {
    // Unwrapped at the top only, `[{enumMember}]` never equalled the
    // `['Red']` a handler produces, and a rule comparing them refused.
    add('Palette', { valueType: 'Colour', isList: true, initialValue: [{ enumMember: 'Red' }] });
    eq(foldProjection(model(), [], 'Palette', {}), ['Red'], 'unwrapped inside the list');
    eq(sandbox.evDeepEqual([{ enumMember: 'Red' }], ['Red']), true, 'and equal to the built one');
  });

  check('a projection nothing moves yet is legal and reads as where it starts', () => {
    add('Untouched', { valueType: 'integer', initialValue: 41, handlers: [] });
    eq(foldProjection(model(), [{ type: 'Nudged', data: {} }], 'Untouched', {}), 41, 'nothing moved it');
  });

  check('an integer projection is offered increment and decrement', () => {
    // The operations a projection may use come from its own declared
    // type, wherever it lives.
    add('Nudges', {
      valueType: 'integer', initialValue: 0,
      handlers: [{ event: 'Nudged', operation: 'increment', value: 1 }],
    });
    eq(foldProjection(model(), [{ type: 'Nudged', data: {} }, { type: 'Nudged', data: {} }], 'Nudges', {}),
      2, 'incremented twice');
  });
}

// ---------------------------------------------------------------
// 20. Scenarios over projections.
//
// One projection per scenario, and its Then is that projection's value.
// Asserting four properties of a course over one Given is four
// scenarios sharing that Given – each answerable, each drifting alone.
// ---------------------------------------------------------------
{
  const store_ = (id, model, body) => {
    const complete = { ...body, then: deriveProjectionScenarioThen(model, body) };
    const key = generateId();
    addDefinition('projection-scenario-definition', id, key, complete);
    return key;
  };

  check('a scenario over a global numbering derives what it issues next', () => {
    const { id, model } = open_(SEQUENCE);
    const key = store_(id, model(), {
      projection: 'CourseNumbering',
      given: [
        { event: 'CourseDefined', data: { courseId: 'c1', capacity: 5 } },
        { event: 'CourseDefined', data: { courseId: 'c2', capacity: 5 } },
      ],
    });
    const stored = model()['projection-scenario-definitions'][key];
    eq(stored.then, 'c3', 'the next id to issue');
    eq(runProjectionScenario(model(), stored).status, 'current', 'and it runs current');
  });

  check('a scenario over a parameterised projection is per partition', () => {
    const { id, model } = open_(TENANT);
    const given = [
      { event: 'TenantRegistered', data: { tenantId: 't1' } },
      { event: 'CourseDefined', data: { tenantId: 't1', courseId: 'c1', capacity: 1, courseNumber: '1' } },
      { event: 'CourseDefined', data: { tenantId: 't2', courseId: 'c2', capacity: 1, courseNumber: '1' } },
    ];
    // Three scenarios rather than three reads: the same Given, asked
    // three questions, each of which can drift without the others.
    const at = (tenantId) => {
      const key = store_(id, model(), {
        projection: 'TenantCourseNumbering', tags: { tenantId: { tagType: 'TenantId', tagValue: tenantId } }, given,
      });
      // Read the model *after* the write: a member expression evaluates
      // its object before its key, so indexing model() inline would
      // look in the snapshot taken before this scenario was added.
      return model()['projection-scenario-definitions'][key].then;
    };
    eq([at('t1'), at('t2'), at('t3')], ['2', '2', '1'], 'each tenant counted on its own');
  });

  check('a grouped projection and a top-level one are asserted the same way', () => {
    const { id, model } = open_(SEQUENCE);
    sandbox.createGroup(id, 'Course', { name: 'courseId', tagType: 'CourseId' });
    sandbox.moveProjectionIntoGroup(id, 'CourseCapacity', 'Course');
    const given = [{ event: 'CourseDefined', data: { courseId: 'c1', capacity: 9 } }];
    const capacity = store_(id, model(), {
      projection: 'Course.capacity', tags: { courseId: { tagType: 'CourseId', tagValue: 'c1' } }, given,
    });
    const numbering = store_(id, model(), {
      projection: 'CourseNumbering', given,
    });
    eq(model()['projection-scenario-definitions'][capacity].then, 9, 'the grouped one, by its qualified name');
    eq(model()['projection-scenario-definitions'][numbering].then, 'c2',
      'and the standalone one, in the same shape');
  });

  check('a value a projection really holds is not mistaken for an absent Then', () => {
    const { id, model } = open_(SEQUENCE);
    // `null`, `0` and `[]` are answers. A Then read by truthiness would
    // call all three "not run yet".
    const key = store_(id, model(), {
      projection: 'CourseSubscribedStudentIds', tags: { courseId: { tagType: 'CourseId', tagValue: 'c1' } }, given: [],
    });
    const stored = model()['projection-scenario-definitions'][key];
    eq(stored.then, [], 'an empty list is what it folds to');
    eq(runProjectionScenario(model(), stored).status, 'current', 'and it runs current, not broken');
  });

  check('changing what a projection does is reported as drift', () => {
    const { id, model } = open_(SEQUENCE);
    const key = store_(id, model(), {
      projection: 'CourseNumbering',
      given: [{ event: 'CourseDefined', data: { courseId: 'c1', capacity: 5 } }],
    });
    // Stop it advancing at all, so the fold is its initial value again
    // rather than the successor of what CourseDefined carried.
    const body = deepClone(model()['projection-definitions'].CourseNumbering);
    body.handlers = [];
    updateDefinition('projection-definition', id, 'CourseNumbering', body);
    const result = runProjectionScenario(model(), model()['projection-scenario-definitions'][key]);
    eq(result.status, 'drifted', 'status');
    eq([result.expected, result.actual], ['c2', 'c1'], 'what it was, and what it is now');
  });

  check('a scenario never stops you deleting the projection it is about', () => {
    const { id, model } = open_(SEQUENCE);
    const key = store_(id, model(), {
      projection: 'CourseNumbering', given: [],
    });
    // Only the scenario and the command read it; drop the command first,
    // and the scenario must not be what refuses.
    const define = lists(model()['command-definitions'].DefineCourse);
    define.properties = [{ name: 'courseId', propertyType: 'CourseId', isOptional: false, isList: false },
      { name: 'capacity', propertyType: 'integer', isOptional: false, isList: false }];
    // Supplying the id instead of minting it – which is what makes the
    // numbering unreferenced, and the point of the check.
    define.boundary = [];
    define.publishes[0].parameters.courseId = { parameterName: 'courseId' };
    updateDefinition('command-definition', id, 'DefineCourse', define);
    removeDefinition('projection-definition', id, 'CourseNumbering');
    eq('CourseNumbering' in model()['projection-definitions'], false, 'gone');
    eq(runProjectionScenario(model(), model()['projection-scenario-definitions'][key]).status,
      'broken', 'and the scenario says so rather than passing');
  });

  check('renaming a projection carries every scenario about it', () => {
    const { id, model } = open_(SEQUENCE);
    const key = store_(id, model(), {
      projection: 'CourseNumbering',
      given: [{ event: 'CourseDefined', data: { courseId: 'c1', capacity: 5 } }],
    });
    renameDefinition('projection-definition', id, 'CourseNumbering', 'CourseIds');
    const stored = model()['projection-scenario-definitions'][key];
    eq(stored.projection, 'CourseIds', 'the reference followed');
    eq(runProjectionScenario(model(), stored).status, 'current', 'still current');
  });

  check('renaming an event moves a projection scenario Given with it', () => {
    const { id, model } = open_(SEQUENCE);
    const key = store_(id, model(), {
      projection: 'CourseNumbering',
      given: [{ event: 'CourseDefined', data: { courseId: 'c1', capacity: 5 } }],
    });
    renameDefinition('event-definition', id, 'CourseDefined', 'CourseOpened');
    const stored = model()['projection-scenario-definitions'][key];
    eq(stored.given[0].event, 'CourseOpened', 'the Given followed');
    eq(runProjectionScenario(model(), stored).status, 'current', 'still current');
  });

  check('a scenario with wrong arguments saves, and the break is its run\'s to report', () => {
    const { id, model } = open_(TENANT);
    const stored = (body) => {
      const key = generateId();
      addDefinition('projection-scenario-definition', id, key, { given: [], then: null, ...body });
      return model()['projection-scenario-definitions'][key];
    };
    eq(runProjectionScenario(model(), stored({
      projection: 'TenantCourseNumbering', tags: { tenantId: { tagType: 'TenantId', tagValue: null } },
    })).status, 'broken', 'read tagged by no value');
    eq(runProjectionScenario(model(), stored({ projection: 'NoSuchThing' })).status,
      'broken', 'a projection this model does not define');
    // An extra argument is inert – the fold never reads it – so that
    // scenario stores as written and is judged only on its Then.
    stored({ projection: 'CourseNumbering', arguments: { tenantId: 't1' } });
  });

  check('a scenario over a grouped projection is read by its tags', () => {
    const { id, model } = openCounter();
    const given = [
      { event: 'Ticked', data: { counterId: 'x1' } },
      { event: 'Ticked', data: { counterId: 'x2' } },
      { event: 'Ticked', data: { counterId: 'x1' } },
    ];
    const at = (counterId) => {
      const key = store_(id, model(), {
        projection: 'Counter.total', tags: { counterId: { tagType: 'CounterId', tagValue: counterId } }, given,
      });
      return model()['projection-scenario-definitions'][key].then;
    };
    eq([at('x1'), at('x2')], [2, 1], 'each counter counted its own');
  });

  check('a projection scenario round-trips through an export', () => {
    const { id, model } = open_(SEQUENCE);
    store_(id, model(), {
      projection: 'CourseNumbering',
      given: [{ event: 'CourseDefined', data: { courseId: 'c1', capacity: 5 } }],
    });
    const envelope = buildShareEnvelope(model(), []);
    // Two ship with this model, and this is the third.
    eq(envelope.projectionScenarioDefinitions.length, 3, 'exported');
    const before = definitionsToSchema(model());
    const importedId = importModelFromEnvelope(envelope).modelId;
    const imported = sandbox.projectState()[importedId];
    if (!imported) throw new Error('import produced no model for id ' + importedId);
    eq(definitionsToSchema(imported), before, 'the definitions came back');
    const stored = Object.values(imported['projection-scenario-definitions'])[0];
    eq(runProjectionScenario(imported, stored).status, 'current', 'and it still runs current');
  });
}

// ---------------------------------------------------------------
// A fan chained off another fan (`Course(each student.courses)`)
// inherits its list: a parameter zipped with it pairs each course with
// the element its *student* came from – not with the course's own
// position in the flattened list, which runs past the list as soon as
// a student holds more than one course.
// ---------------------------------------------------------------
{
  const { id, model } = openBlank('Chained fan');
  sandbox.createGroup(id, 'Student', { name: 'studentId', tagType: 'StudentId' });
  sandbox.createGroup(id, 'Course', { name: 'courseId', tagType: 'CourseId' });
  addDefinition('custom-type-definition', id, 'Requirement', {
    properties: [{ name: 'studentId', propertyType: 'StudentId' }, { name: 'minimum', propertyType: 'integer' }],
  });
  const prop = (name, propertyType, isList = false) => ({ name, propertyType, isOptional: false, isList });
  addTaggedEvent(id, 'Enrolled', { properties: [prop('studentId', 'StudentId'), prop('courseId', 'CourseId')] });
  addTaggedEvent(id, 'CapacitySet', { properties: [prop('courseId', 'CourseId'), prop('capacity', 'integer')] });
  addTaggedEvent(id, 'Checked', { properties: [prop('requirements', 'Requirement', true)] });
  addDefinition('projection-definition', id, 'Student.courses', {
    valueType: 'CourseId', isList: true, initialValue: [],
    handlers: [{ event: 'Enrolled', operation: 'append', value: { eventProperty: 'courseId' } }],
  });
  addDefinition('projection-definition', id, 'Course.capacity', {
    valueType: 'integer', isList: false, initialValue: 0,
    handlers: [{ event: 'CapacitySet', operation: 'set', value: { eventProperty: 'capacity' } }],
  });
  addDefinition('command-definition', id, 'Check', {
    properties: [prop('requirements', 'Requirement', true)],
    boundary: [
      { alias: 'student', group: 'Student', tags: { studentId: { each: { parameterName: 'requirements', property: 'studentId' } } } },
      { alias: 'course', group: 'Course', tags: { courseId: { each: { alias: 'student', property: 'courses' } } } },
    ],
    conditions: [{
      leftHandSide: { alias: 'course', property: 'capacity' }, predicate: 'greaterThanOrEquals',
      rightHandSide: { parameterName: 'requirements', property: 'minimum' }, rejection: 'A course is too small.',
    }],
    publishes: [{ name: 'Checked', parameters: { requirements: { parameterName: 'requirements' } } }],
  });
  const log = [
    { type: 'Enrolled', data: { studentId: 's1', courseId: 'cA' } },
    { type: 'Enrolled', data: { studentId: 's1', courseId: 'cB' } },
    { type: 'Enrolled', data: { studentId: 's3', courseId: 'cA' } },
    { type: 'CapacitySet', data: { courseId: 'cA', capacity: 10 } },
    { type: 'CapacitySet', data: { courseId: 'cB', capacity: 3 } },
  ];

  check('a chained fan pairs a zipped parameter by the element it came from', () => {
    eq(sandbox.isZipped(model(), model()['command-definitions'].Check, lists(model()['command-definitions'].Check).conditions[0],
      { parameterName: 'requirements', property: 'minimum' }), true, 'the minimum is zipped with the courses');
    // s1's courses are cA (10) and cB (3) and s1 asks for 5; s2 holds none.
    const result = evaluateCommand(model(), log, 'Check', {
      requirements: [{ studentId: 's1', minimum: 5 }, { studentId: 's2', minimum: 1 }],
    });
    eq(result.outcome, 'rejected', 'cB is checked against s1\'s minimum, not s2\'s');
    eq(result.failedRule.atInstance, 1, 'the second course bound, cB');
    const fine = evaluateCommand(model(), log, 'Check', {
      requirements: [{ studentId: 's2', minimum: 100 }, { studentId: 's3', minimum: 5 }],
    });
    eq(fine.outcome, 'published', 's3\'s one course, cA (10), meets s3\'s 5 – s2 holds none');
    eq(fine.reads.course.instances.map((i) => i.id), ['cA'], 'a group fanned off a group, one instance per course');
    eq(advisedOtherwise(model()), [], 'and the model is clean');
  });
}

// ---------------------------------------------------------------
// The event store: an unreadable log is moved aside, never sat on
// where the next append would overwrite the only copy.
// ---------------------------------------------------------------
{
  open_(GROUPED);
  const logKey = [...store.keys()].find((k) => /:events:v\d+$/.test(k));

  check('a corrupt log is moved aside rather than erased on the next append', () => {
    store.set(logKey, '{not json');
    // A write from outside `appendEvents` – another tab, a hand in
    // devtools – is only seen once the revision moves, which is what
    // this simulates.
    sandbox.bumpLogRevision();
    eq(sandbox.projectState(), {}, 'projects empty');
    eq(store.get(logKey + ':corrupt'), '{not json', 'raw value preserved');
    eq(store.has(logKey), false, 'live key cleared');
    const id = sandbox.createDcbModel('Fresh');
    eq(Object.keys(sandbox.projectState()), [id], 'append starts a fresh log');
    eq(store.get(logKey + ':corrupt'), '{not json', 'backup untouched');
  });

  check('a stored value that is not an array is treated the same', () => {
    store.set(logKey, '{}');
    sandbox.bumpLogRevision();
    eq(sandbox.projectState(), {}, 'projects empty');
    eq(store.get(logKey + ':corrupt'), '{}', 'raw value preserved');
  });
}

// ---------------------------------------------------------------
// Reference symmetry: whatever computeReferences sees, a rename must
// move. Walked over every reference in every shipped model – a
// reference site visible to one direction and not the other leaves a
// dangling name here.
// ---------------------------------------------------------------
{
  const KINDS = [
    'group-definition', 'event-definition', 'projection-definition', 'command-definition',
    'custom-type-definition', 'scenario-definition', 'projection-scenario-definition',
  ];
  const collOf = (kind) => kind + 's';

  const dangling = (m) => {
    const out = [];
    for (const kind of KINDS) {
      for (const [n, b] of Object.entries(m[collOf(kind)])) {
        const refs = sandbox.computeReferences(m, kind, n, b);
        for (const targetKind of KINDS) {
          for (const r of refs[targetKind]) {
            if (!(r in m[collOf(targetKind)])) out.push(`${kind} ${n} -> ${targetKind} ${r}`);
          }
        }
      }
    }
    return out;
  };

  for (const i of [0, 1, 2, 3, 4, GROUPED]) {
    check(`shipped model ${i}: every computed reference survives renaming its target`, () => {
      const { id, model } = open_(i);
      eq(dangling(model()), [], 'baseline has no dangling references');
      // Every (kind, name) anything references – renamed one by one.
      const targets = [];
      const seen = new Set();
      for (const kind of KINDS) {
        for (const [n, b] of Object.entries(model()[collOf(kind)])) {
          const refs = sandbox.computeReferences(model(), kind, n, b);
          for (const targetKind of KINDS) {
            for (const r of refs[targetKind]) {
              const tag = targetKind + ':' + r;
              if (!seen.has(tag)) { seen.add(tag); targets.push({ kind: targetKind, name: r }); }
            }
          }
        }
      }
      for (const target of targets) {
        if (!(target.name in model()[collOf(target.kind)])) continue;
        renameDefinition(target.kind, id, target.name, target.name + 'X');
      }
      eq(dangling(model()), [], 'no reference was left behind');
      eq(sandbox.modelAdvisories(model()).filter((a) => /does not define|has no projection/.test(a.message)), [],
        'and no read lost what it reads');
    });
  }
}

// ---------------------------------------------------------------
// Validation: identifier operands are judged by structure, not by
// their rendered text – a literal may contain '?' and still be a
// value, while an operand missing its name is a gap however it prints.
// ---------------------------------------------------------------
{
  const { id, model } = open_(GROUPED);

  check('a literal tag containing "?" is a value, not a gap', () => {
    const body = lists(model()['command-definitions'].ChangeCourseCapacity);
    body.boundary[0].tags.courseId = { tagType: 'CourseId', tagValue: 'what?' };
    updateDefinition('command-definition', id, 'ChangeCourseCapacity', body);
    eq(model()['command-definitions'].ChangeCourseCapacity.boundary[0].tags.courseId.tagValue, 'what?', 'stored');
    eq(sandbox.modelAdvisories(model()).filter((a) => a.name === 'ChangeCourseCapacity'), [], 'and no gap advised');
  });

  check('a tag operand missing its name saves, and the advisory names the gap', () => {
    const body = lists(model()['command-definitions'].ChangeCourseCapacity);
    body.boundary[0].tags.courseId = { parameterName: '' };
    updateDefinition('command-definition', id, 'ChangeCourseCapacity', body);
    eq(sandbox.modelAdvisories(model()).some(
      (a) => a.name === 'ChangeCourseCapacity' && /with no value for its "courseId" tag/.test(a.message)
    ), true, 'the incomplete operand is reported');
  });
}

// ---------------------------------------------------------------
// Optional properties. `null` is the one spelling of "no value": an
// unset optional command property reaches everything as null, an
// unmapped optional event property publishes the explicit null, and
// the empty string stays a value of its own. Where a null would
// become a tag – a binding's identifier, an exclusion, a partition –
// evaluation errors instead, and an advisory says so ahead of time.
// ---------------------------------------------------------------
{
  const { id, model } = openBlank('Optional');
  const broken = (what, fn) => check(what, () => {
    try {
      fn();
    } catch (error) {
      if (error.name !== 'EvaluationError') throw new Error(`threw ${error.name}: ${error.message}`);
      return;
    }
    throw new Error('did not fail');
  });

  sandbox.createGroup(id, 'Anordnung', { name: 'anordnungId', tagType: 'AnordnungId' });
  addTaggedEvent(id, 'AnordnungErzeugt', {
    properties: [
      { name: 'anordnungId', propertyType: 'AnordnungId', isOptional: false, isList: false },
      { name: 'notiz', propertyType: 'string', isOptional: true, isList: false },
    ],
  });
  addDefinition('command-definition', id, 'ErzeugeAnordnung', {
    properties: [
      { name: 'anordnungId', propertyType: 'AnordnungId', isOptional: false, isList: false },
      { name: 'notiz', propertyType: 'string', isOptional: true, isList: false },
    ],
    // No boundary: the caller says which Anordnung, and nothing here
    // tests its state – a read would widen the append condition and
    // decide nothing.
    boundary: [],
    conditions: [],
    publishes: [{
      name: 'AnordnungErzeugt',
      parameters: { anordnungId: { parameterName: 'anordnungId' }, notiz: { parameterName: 'notiz' } },
    }],
  });
  // The same event without the optional mapping: the null is published
  // without anything having to say so.
  addDefinition('command-definition', id, 'ErzeugeOhneNotiz', {
    properties: [{ name: 'anordnungId', propertyType: 'AnordnungId', isOptional: false, isList: false }],
    boundary: [],
    conditions: [],
    publishes: [{ name: 'AnordnungErzeugt', parameters: { anordnungId: { parameterName: 'anordnungId' } } }],
  });

  check('an unset optional property publishes the explicit null', () => {
    const outcome = evaluateCommand(model(), [], 'ErzeugeAnordnung', { anordnungId: 'a1' });
    eq(outcome.outcome, 'published', 'runs, not broken');
    eq(outcome.events[0].data, { anordnungId: 'a1', notiz: null }, 'the key is there, holding null');
  });

  check('an explicit null and an absent key are the same call', () => {
    const absent = evaluateCommand(model(), [], 'ErzeugeAnordnung', { anordnungId: 'a1' });
    const explicit = evaluateCommand(model(), [], 'ErzeugeAnordnung', { anordnungId: 'a1', notiz: null });
    eq(absent.events, explicit.events, 'same publication');
  });

  check('the empty string is a value, not the null', () => {
    const outcome = evaluateCommand(model(), [], 'ErzeugeAnordnung', { anordnungId: 'a1', notiz: '' });
    eq(outcome.events[0].data.notiz, '', 'kept as typed');
  });

  broken('a required property is still required',
    () => evaluateCommand(model(), [], 'ErzeugeAnordnung', { notiz: 'n' }));

  check('an unmapped optional event property publishes null, advisory-free', () => {
    const outcome = evaluateCommand(model(), [], 'ErzeugeOhneNotiz', { anordnungId: 'a1' });
    eq(outcome.events[0].data, { anordnungId: 'a1', notiz: null }, 'the omission is the null');
    eq(sandbox.modelAdvisories(model()).filter((a) => a.kind !== 'group-definition').length, 0,
      'nothing here is a hazard');
  });

  check('a condition reads the null; isEmpty holds, ordering breaks', () => {
    const body = lists(model()['command-definitions'].ErzeugeAnordnung);
    body.conditions = [{ leftHandSide: { parameterName: 'notiz' }, predicate: 'isNotEmpty' }];
    updateDefinition('command-definition', id, 'ErzeugeAnordnung', body);
    const outcome = evaluateCommand(model(), [], 'ErzeugeAnordnung', { anordnungId: 'a1' });
    eq(outcome.outcome, 'rejected', 'an ordinary rejection, not an error');
    body.conditions = [{ leftHandSide: { parameterName: 'notiz' }, predicate: 'lessThan', rightHandSide: 3 }];
    updateDefinition('command-definition', id, 'ErzeugeAnordnung', body);
    let name = null;
    try { evaluateCommand(model(), [], 'ErzeugeAnordnung', { anordnungId: 'a1' }); } catch (error) { name = error.name; }
    eq(name, 'EvaluationError', 'null has no place in an ordering');
    body.conditions = [];
    updateDefinition('command-definition', id, 'ErzeugeAnordnung', body);
  });

  // A projection reading the optional property, in a group – the fold
  // sees the same null whether the Given spelled it out or left the key
  // off.
  addDefinition('projection-definition', id, 'Anordnung.notiz', {
    valueType: 'string', isList: false,
    initialValue: null,
    handlers: [{ event: 'AnordnungErzeugt', operation: 'set', value: { eventProperty: 'notiz' } }],
  });

  check('the fold reads an omitted optional event property as null', () => {
    const log = [{ type: 'AnordnungErzeugt', data: { anordnungId: 'a1' } }];
    eq(foldMember(model(), log, 'Anordnung', 'notiz', 'a1'), null, 'null, not undefined');
    eq(foldMember(model(), [
      { type: 'AnordnungErzeugt', data: { anordnungId: 'a1', notiz: 'da' } },
    ], 'Anordnung', 'notiz', 'a1'), 'da', 'and a value when one is there');
  });

  check('a Given step may leave an optional property out', () => {
    const scenario = {
      command: 'ErzeugeOhneNotiz',
      given: [{ event: 'AnordnungErzeugt', data: { anordnungId: 'a0' } }],
      when: { arguments: { anordnungId: 'a1' } },
    };
    eq(deriveThen(model(), scenario).outcome, 'published', 'the scenario runs');
  });

  check('an unset optional tag-marked property writes no tag', () => {
    sandbox.createGroup(id, 'Festlegung', { name: 'festlegungId', tagType: 'FestlegungId' });
    addTaggedEvent(id, 'FestlegungGeprueft', {
      properties: [{ name: 'festlegungId', propertyType: 'FestlegungId', isOptional: true, isList: false }],
    });
    eq(tagsOfEvent(model(), 'FestlegungGeprueft', { festlegungId: null }), [], 'no phantom instance');
    eq(tagsOfEvent(model(), 'FestlegungGeprueft', { festlegungId: 'f1' }),
      ['FestlegungId:f1'], 'the tag is back the moment the value is');
  });

  check('a boundary identifier from an unset optional errors, and the advisory said so', () => {
    addDefinition('command-definition', id, 'PruefeFestlegung', {
      properties: [{ name: 'festlegungId', propertyType: 'FestlegungId', isOptional: true, isList: false }],
      boundary: [{ alias: 'festlegung', group: 'Festlegung', tags: { festlegungId: { parameterName: 'festlegungId' } } }],
      conditions: [],
      publishes: [{ name: 'FestlegungGeprueft', parameters: { festlegungId: { parameterName: 'festlegungId' } } }],
    });
    eq(sandbox.modelAdvisories(model()).some(
      (a) => a.name === 'PruefeFestlegung' && /optional parameter "festlegungId"/.test(a.message)
    ), true, 'the hazard is advised before any value is unset');
    let name = null;
    try { evaluateCommand(model(), [], 'PruefeFestlegung', {}); } catch (error) { name = error.name; }
    eq(name, 'EvaluationError', 'unset at the boundary is the promised error');
    eq(evaluateCommand(model(), [], 'PruefeFestlegung', { festlegungId: 'f1' }).outcome,
      'published', 'and with a value it runs as ever');
    removeDefinition('command-definition', id, 'PruefeFestlegung');
  });

  check('a required event property fed from an optional parameter is advised', () => {
    const body = lists(model()['command-definitions'].ErzeugeAnordnung);
    body.properties = body.properties.map((p) => p.name === 'anordnungId' ? { ...p, isOptional: true } : p);
    addDefinition('command-definition', id, 'WackligErzeugen', body);
    eq(sandbox.modelAdvisories(model()).some(
      (a) => a.name === 'WackligErzeugen' && /publishes null into/.test(a.message)
    ), true, 'null into a required property is a hazard worth a line');
    removeDefinition('command-definition', id, 'WackligErzeugen');
  });

  // 11.0: an optional list is allowed, its null its absence.
  check('an optional list is allowed, and null is its absence', () => {
    addTaggedEvent(id, 'Doppelt', {
      properties: [{ name: 'notizen', propertyType: 'string', isOptional: true, isList: true }],
    });
    eq(sandbox.modelAdvisories(model()).filter((a) => a.name === 'Doppelt' && /optional/.test(a.message)), [], 'no advisory');
    removeDefinition('event-definition', id, 'Doppelt');
  });
}

// ---------------------------------------------------------------
// The demoted validations still hold the shipped models to the old
// standard: every predefined model loads without a single advisory.
// ---------------------------------------------------------------
check('every predefined model ships advisory-clean', () => {
  // `PREDEFINED_MODELS` is a top-level const, invisible on the vm's
  // global – walked by index until the loader runs out instead.
  let count = 0;
  for (let i = 0; ; i++) {
    let model;
    try { model = build(i); } catch { break; }
    count += 1;
    const found = sandbox.modelAdvisories(model);
    if (found.length) {
      throw new Error(`model ${i}: ${found.map((a) => `${a.name}: ${a.message}`).join('; ')}`);
    }
  }
  eq(count >= 5, true, 'all shipped models were actually checked');
});

// ---------------------------------------------------------------
// One fact per event.
//
// The reassignment shape – one command moving two instructors' partitions
// in opposite directions – is expressed by *splitting the event*: an
// Assigned and an Unassigned each carry one instructor tag, so one
// plain handler per event type is enough; an event that names two
// instances of one type is the ambiguity the advisory points out.
// ---------------------------------------------------------------
{
  function openAssignment() {
    const { id, model } = openBlank('Assignment');
    sandbox.createGroup(id, 'Course', { name: 'courseId', tagType: 'CourseId' });
    sandbox.createGroup(id, 'Instructor', { name: 'instructorId', tagType: 'InstructorId' });
    addTaggedEvent(id, 'Assigned', {
      properties: [
        { name: 'courseId', propertyType: 'CourseId', isOptional: false, isList: false },
        { name: 'instructorId', propertyType: 'InstructorId', isOptional: false, isList: false },
      ],
    });
    // The predecessor's own fact. Its identifier is optional: a first
    // assignment replaces nobody, and a null identifier carries no tag,
    // so that event reaches no partition at all – a recorded no-op.
    addTaggedEvent(id, 'Unassigned', {
      properties: [
        { name: 'courseId', propertyType: 'CourseId', isOptional: false, isList: false },
        { name: 'instructorId', propertyType: 'InstructorId', isOptional: true, isList: false },
      ],
    });
    addDefinition('projection-definition', id, 'Course.instructorId', {
      valueType: 'InstructorId', isList: false, initialValue: null,
      handlers: [{ event: 'Assigned', operation: 'set', value: { eventProperty: 'instructorId' } }],
    });
    addDefinition('projection-definition', id, 'Instructor.instructedCourses', {
      valueType: 'CourseId', isList: true, initialValue: [],
      handlers: [
        { event: 'Assigned', operation: 'append', value: { eventProperty: 'courseId' } },
        { event: 'Unassigned', operation: 'remove', value: { eventProperty: 'courseId' } },
      ],
    });
    addDefinition('command-definition', id, 'Assign', {
      properties: [
        { name: 'courseId', propertyType: 'CourseId', isOptional: false, isList: false },
        { name: 'instructorId', propertyType: 'InstructorId', isOptional: false, isList: false },
      ],
      // The new instructor is asserted by the caller and tested by
      // nothing, so it is not read. The *previous* one is read, because
      // the rule is about it – and because the `Unassigned` tag is
      // derived from `course.instructorId`, which is a claim about
      // state this command looked at.
      boundary: [
        { alias: 'course', group: 'Course', tags: { courseId: { parameterName: 'courseId' } } },
        { alias: 'previousInstructor', group: 'Instructor',
          tags: { instructorId: { alias: 'course', property: 'instructorId' } } },
      ],
      conditions: [
        { leftHandSide: { alias: 'previousInstructor', property: 'instructedCourses' },
          predicate: 'contains', rightHandSide: { parameterName: 'courseId' },
          rejection: 'Previous instructor does not teach this course' },
      ],
      publishes: [
        { name: 'Assigned', parameters: {
          courseId: { parameterName: 'courseId' },
          instructorId: { parameterName: 'instructorId' },
        } },
        { name: 'Unassigned', parameters: {
          courseId: { parameterName: 'courseId' },
          instructorId: { alias: 'course', property: 'instructorId' },
        } },
      ],
    });
    return { id, model };
  }

  const assigned = (courseId, instructorId) =>
    ({ type: 'Assigned', data: { courseId, instructorId } });
  const unassigned = (courseId, instructorId) =>
    ({ type: 'Unassigned', data: { courseId, instructorId } });

  check('the split events move the two partitions in opposite directions', () => {
    const { model } = openAssignment();
    const log = [assigned('c1', 'i1'), assigned('c1', 'i2'), unassigned('c1', 'i1')];
    eq(foldMember(model(), log, 'Instructor', 'instructedCourses', 'i2'), ['c1'],
      'the new instructor gains the course');
    eq(foldMember(model(), log, 'Instructor', 'instructedCourses', 'i1'), [],
      'the previous instructor loses it');
  });

  check('an Unassigned with a null identifier carries no tag and reaches nobody', () => {
    const { model } = openAssignment();
    const log = [assigned('c1', 'i1'), unassigned('c1', null)];
    eq(foldMember(model(), log, 'Instructor', 'instructedCourses', 'i1'), ['c1'],
      'a first assignment removes nothing from anyone');
  });

  check('the condition over the bound previous instructor still decides', () => {
    const { model } = openAssignment();
    const log = [assigned('c1', 'i1')];
    const result = evaluateCommand(model(), log, 'Assign', { courseId: 'c1', instructorId: 'i2' });
    eq(result.outcome, 'published', 'i1 instructs c1, so the contains condition holds');
    eq(result.events[1].data.instructorId, 'i1', 'and the Unassigned names the predecessor');
  });

  check('an unset identifier is the loud error', () => {
    const { model } = openAssignment();
    let message = '';
    try { evaluateCommand(model(), [], 'Assign', { courseId: 'c1', instructorId: 'i1' }); }
    catch (error) { message = error.message; }
    eq(/unset \(null\)/.test(message), true, 'errored: ' + message);
  });

  check('an event naming two instances of one type is flagged as ambiguous', () => {
    const { id, model } = openAssignment();
    const ambiguous = () => sandbox.modelAdvisories(model()).some((a) => /Give its handler a condition on one of them .*split the event.*or tag it by one/.test(a.message));
    eq(ambiguous(), false, 'the split-event shape is not ambiguous');
    // The unsplit shape: one event carrying both the new holder and
    // the one replaced – a handler on it fires for both partitions.
    addTaggedEvent(id, 'Reassigned', {
      properties: [
        { name: 'courseId', propertyType: 'CourseId', isOptional: false, isList: false },
        { name: 'instructorId', propertyType: 'InstructorId', isOptional: false, isList: false },
        { name: 'previousInstructorId', propertyType: 'InstructorId', isOptional: true, isList: false },
      ],
    });
    const body = deepClone(model()['group-definitions'].Instructor.projections.find((p) => p.name === 'instructedCourses'));
    body.handlers.push({ event: 'Reassigned', operation: 'append', value: { eventProperty: 'courseId' } });
    updateDefinition('projection-definition', id, 'Instructor.instructedCourses', body);
    const found = sandbox.modelAdvisories(model()).map((a) => a.message).join('; ');
    eq(/Give its handler a condition on one of them .*split the event.*or tag it by one/.test(found), true, 'the advisory names the fixes: ' + found);
  });

  check('a binding off a null-starting projection is advised ahead of time', () => {
    const { model } = openAssignment();
    const found = sandbox.modelAdvisories(model()).map((a) => a.message).join('; ');
    eq(/starts at null – evaluation errors until something sets it/.test(found), true, found);
  });
}

// ---------------------------------------------------------------
// Derived projections (6.0). One predicate over other projections –
// no handlers, no initial value, one boolean – declared once, read by
// command rules, and contributing its
// operands' queries to any boundary that binds it. Exercised against
// the shipped derived variant of the content-decisions family.
// ---------------------------------------------------------------
{
  const DERIVED = PREDEFINED_INDEX('content-decisions-derived');
  const added = { type: 'DocumentAdded', data: { id: 'd1' } };
  const updated = (text) => ({ type: 'TextUpdated', data: { docId: 'd1', text } });
  const published = (text) => ({ type: 'DocumentPublished', data: { docId: 'd1', text } });

  check('a derived projection is its predicate, at every point in the log', () => {
    const model = build(DERIVED);
    const pending = (log) => foldProjection(model, log, 'DocumentHasPendingChanges', { tags: { documentId: 'd1' } });
    eq(pending([]), false, 'null equals null before anything happened');
    eq(pending([added]), true, 'a fresh draft: "" differs from never-published');
    eq(pending([added, updated('a'), published('a')]), false, 'published, nothing since');
    eq(pending([added, updated('a'), published('a'), updated('b'), updated('a')]), false,
      're-typing the published text clears it, with no event saying so');
  });

  check('read in place by a rule, like any projection', () => {
    const model = build(DERIVED);
    eq(foldProjection(model, [added], 'DocumentHasPendingChanges', { tags: { documentId: 'd1' } }), true,
      'read by its tag');
    const refused = evaluateCommand(model, [added, updated('a'), published('a')],
      'PublishDocument', { docId: 'd1' });
    eq(refused.outcome, 'rejected', 'nothing to publish');
    eq(refused.failedRule.text, 'DocumentHasPendingChanges(docId) isTrue', 'refused by the derived read');
    eq(refused.failedRule.leftValue, false, 'and the value it derived is reported');
  });

  check('its query is its operands\' union – the predicate hides nothing', () => {
    const model = build(DERIVED);
    const dcb = sandbox.deriveDcb(model, model['command-definitions'].PublishDocument);
    const derived = dcb.items.filter((item) => item.projection === 'DocumentHasPendingChanges');
    eq(derived.map((item) => item.via).sort(), ['DocumentCurrentText', 'DocumentPublishedText'],
      'one query per projection it folds');
    for (const type of ['TextUpdated', 'DocumentPublished']) {
      eq(derived.some((item) => item.types.includes(type)), true, `${type} reached the query through the derivation`);
    }
  });

  check('a cycle is an advisory and a broken run, never a crash or a hang', () => {
    const { id, model } = openBlank('Cyclic');
    addDefinition('projection-definition', id, 'Chicken', {
      parameters: [], valueType: 'boolean', isList: false,
      derived: { leftHandSide: { projection: 'Egg', arguments: {} }, predicate: 'equals', rightHandSide: true },
    });
    addDefinition('projection-definition', id, 'Egg', {
      parameters: [], valueType: 'boolean', isList: false,
      derived: { leftHandSide: { projection: 'Chicken', arguments: {} }, predicate: 'equals', rightHandSide: true },
    });
    const found = sandbox.modelAdvisories(model()).map((a) => a.message).join('; ');
    eq(/derives from itself/.test(found), true, 'the advisory says so: ' + found);
    let broke = null;
    try { foldProjection(model(), [], 'Chicken', {}); } catch (error) { broke = error; }
    eq(broke && broke.name, 'EvaluationError', 'and running it is the error kind, not a bug');
  });

  check('a non-boolean derived projection is an advisory, not a refusal', () => {
    const { id, model } = open_(DERIVED);
    const body = deepClone(model()['projection-definitions'].DocumentHasPendingChanges);
    body.valueType = 'string';
    updateDefinition('projection-definition', id, 'DocumentHasPendingChanges', body);
    const found = sandbox.modelAdvisories(model()).map((a) => a.message).join('; ');
    eq(/one boolean/.test(found), true, 'the advisory says what it holds: ' + found);
  });

  check('renaming an operand projection rewrites the derived reference', () => {
    const { id, model } = open_(DERIVED);
    renameDefinition('projection-definition', id, 'DocumentCurrentText', 'DocumentDraftText');
    const derived = model()['projection-definitions'].DocumentHasPendingChanges.derived;
    eq(derived.leftHandSide.projection, 'DocumentDraftText', 'the operand moved with the rename');
  });

}

// ---------------------------------------------------------------
// Derived computations (9.0). A derived projection may compute one
// number from two – add, subtract, multiply, min, max – in place of
// comparing. Exercised against the shipped developer-hours model,
// whose remaining hours are the weekly budget less the week's
// allocations: two operands kept per different tags.
// ---------------------------------------------------------------
{
  const HOURS = PREDEFINED_INDEX('developer-hours');
  const registered = { type: 'DeveloperRegistered', data: { developerId: 'd1', seniorityLevel: 3, availableHoursPerWeek: 40 } };
  const allocated = (week, requestedHours) =>
    ({ type: 'HoursAllocated', data: { projectId: 'p1', developerId: 'd1', week, requestedHours } });
  const remaining = (model, log, week) =>
    foldProjection(model, log, 'DeveloperRemainingHoursForWeek', { tags: { developerId: 'd1', week } });

  check('a computation is its operator over its operands, at every point in the log', () => {
    const model = build(HOURS);
    eq(remaining(model, [], 12), 0, 'nothing registered, nothing allocated');
    eq(remaining(model, [registered], 12), 40, 'the whole weekly budget');
    eq(remaining(model, [registered, allocated(12, 30)], 12), 10, 'less that week\'s allocations');
    eq(remaining(model, [registered, allocated(12, 30)], 13), 40, 'another week is untouched');
  });

  check('each operator computes, and a null side yields null', () => {
    const { id, model } = openBlank('Arithmetic');
    addDefinition('custom-type-definition', id, 'AccountId', { schema: { type: 'string' }, isTag: true });
    addTaggedEvent(id, 'Credited', { properties: [
      { name: 'accountId', propertyType: 'AccountId', isOptional: false, isList: false },
      { name: 'amount', propertyType: 'integer', isOptional: false, isList: false },
    ] });
    const tags = [{ name: 'accountId', tagType: 'AccountId' }];
    const own = { accountId: { parameterName: 'accountId' } };
    addDefinition('projection-definition', id, 'Balance', {
      tags, valueType: 'integer', isList: false, initialValue: 0,
      handlers: [{ event: 'Credited', operation: 'increment', value: { eventProperty: 'amount' } }],
    });
    addDefinition('projection-definition', id, 'LastCredit', {
      tags, valueType: 'integer', isList: false, initialValue: null,
      handlers: [{ event: 'Credited', operation: 'set', value: { eventProperty: 'amount' } }],
    });
    const compute = (operator, right) => {
      addDefinition('projection-definition', id, `By${operator}`, {
        tags, valueType: 'integer', isList: false,
        derived: { leftHandSide: { projection: 'Balance', tags: own }, operator, rightHandSide: right },
      });
      return (log) => foldProjection(model(), log, `By${operator}`, { tags: { accountId: 'a1' } });
    };
    const credit = (amount) => ({ type: 'Credited', data: { accountId: 'a1', amount } });
    eq(compute('add', 3)([credit(5)]), 8, 'add');
    eq(compute('subtract', 3)([credit(5)]), 2, 'subtract');
    eq(compute('multiply', 3)([credit(5)]), 15, 'multiply');
    eq(compute('min', 3)([credit(5)]), 3, 'min');
    eq(compute('max', 3)([credit(5)]), 5, 'max');
    const withLast = (log) => {
      addDefinition('projection-definition', id, 'BalanceAndLast', {
        tags, valueType: 'integer', isList: false,
        derived: { leftHandSide: { projection: 'Balance', tags: own }, operator: 'add',
          rightHandSide: { projection: 'LastCredit', tags: own } },
      });
      return foldProjection(model(), log, 'BalanceAndLast', { tags: { accountId: 'a1' } });
    };
    eq(withLast([]), null, 'nothing credited yet: null in, null out');
    const found = sandbox.modelAdvisories(model()).filter((a) => a.name === 'BalanceAndLast').map((a) => a.message).join('; ');
    eq(/can be null/.test(found), true, 'and the advisory said so ahead of time: ' + found);
  });

  check('a rule ordering against a computed null is an error, never a rejection', () => {
    const { id, model } = open_(HOURS);
    const body = deepClone(model()['projection-definitions'].DeveloperAvailableHoursPerWeek);
    body.initialValue = null;
    updateDefinition('projection-definition', id, 'DeveloperAvailableHoursPerWeek', body);
    const command = lists(model()['command-definitions'].AllocateHours);
    command.conditions = command.conditions.slice(3);
    updateDefinition('command-definition', id, 'AllocateHours', command);
    let broke = null;
    try {
      evaluateCommand(model(), [], 'AllocateHours', { projectId: 'p1', developerId: 'd1', week: 12, requestedHours: 1 });
    } catch (error) { broke = error; }
    eq(broke && broke.name, 'EvaluationError', 'an ordering needs both sides');
  });

  check('its boundary is each operand\'s query, under that operand\'s own tags', () => {
    const model = build(HOURS);
    const dcb = sandbox.deriveDcb(model, model['command-definitions'].AllocateHours);
    const derived = dcb.items.filter((item) => item.projection === 'DeveloperHasHoursForWeek');
    eq(derived.map((item) => [item.via, item.tags, item.types]), [
      ['DeveloperAvailableHoursPerWeek', ['DeveloperId:{developerId}'], ['DeveloperRegistered']],
      ['DeveloperAllocatedHoursForWeek', ['DeveloperId:{developerId}', 'WeekNumber:{week}'], ['HoursAllocated']],
    ], 'the registration is not tagged by the week, and is still in the boundary');
  });

  check('a derived projection in a group reads its siblings by local name, and others by its tag', () => {
    // `Course.full` compares the course's subscriptions – its sibling,
    // read bare, by the group's tag implied – with a limit kept for all
    // courses, a top-level projection read untagged. Read through the
    // group or bound by its qualified name, it is the same queries: the
    // limit a query of its own, never ANDed with the course's tag.
    const { id, model } = openBlank('Derived in a group');
    sandbox.createGroup(id, 'Course', { name: 'courseId', tagType: 'CourseId' });
    const courseId = { name: 'courseId', propertyType: 'CourseId', isOptional: false, isList: false };
    addTaggedEvent(id, 'Subscribed', { properties: [courseId] });
    addTaggedEvent(id, 'LimitSet', { properties: [{ name: 'max', propertyType: 'integer', isOptional: false, isList: false }] });
    addDefinition('projection-definition', id, 'Course.subscriptionCount', {
      valueType: 'integer', isList: false, initialValue: 0,
      handlers: [{ event: 'Subscribed', operation: 'increment', value: 1 }],
    });
    addDefinition('projection-definition', id, 'Limit', {
      tags: [], valueType: 'integer', isList: false, initialValue: 10,
      handlers: [{ event: 'LimitSet', operation: 'set', value: { eventProperty: 'max' } }],
    });
    addDefinition('projection-definition', id, 'Course.full', {
      valueType: 'boolean', isList: false,
      derived: { leftHandSide: { projection: 'subscriptionCount' }, predicate: 'greaterThanOrEquals',
        rightHandSide: { projection: 'Limit', tags: {} } },
    });
    const subscribe = (boundary, leftHandSide) => ({
      properties: [courseId], boundary,
      conditions: [{ leftHandSide, predicate: 'isFalse', rejection: 'The course is full.' }],
      publishes: [{ name: 'Subscribed', parameters: { courseId: { parameterName: 'courseId' } } }],
    });
    const own = { courseId: { parameterName: 'courseId' } };
    addDefinition('command-definition', id, 'SubscribeThroughGroup',
      subscribe([{ alias: 'course', group: 'Course', tags: own }], { alias: 'course', property: 'full' }));
    addDefinition('command-definition', id, 'SubscribeThroughProjection',
      subscribe([{ alias: 'full', projection: 'Course.full', tags: own }], { alias: 'full' }));
    eq(sandbox.modelAdvisories(model()).filter((a) => a.kind !== 'event-definition'), [], 'advisory-clean');

    const queries = (name) => sandbox.deriveDcb(model(), model()['command-definitions'][name]).items
      .map((item) => JSON.stringify([item.tags, item.types])).sort();
    eq(queries('SubscribeThroughGroup'), queries('SubscribeThroughProjection'), 'one boundary, however it is read');
    eq(queries('SubscribeThroughGroup'), [JSON.stringify([['CourseId:{courseId}'], ['Subscribed']]), JSON.stringify([[], ['LimitSet']])],
      'the sibling under the course\'s tag, the limit untagged');

    const log = [{ type: 'Subscribed', data: { courseId: 'c1' } }, { type: 'LimitSet', data: { max: 1 } }];
    eq(evaluateCommand(model(), log, 'SubscribeThroughGroup', { courseId: 'c1' }).outcome, 'rejected',
      'and the decision does depend on it');
    eq(evaluateCommand(model(), log, 'SubscribeThroughGroup', { courseId: 'c2' }).outcome, 'published',
      'another course has its own count');
    eq(foldMember(model(), log, 'Course', 'full', 'c1'), true, 'folded by the group\'s tag alone');
  });

  // A course's free seats, and derived projections over them that take
  // what the reader asks about as an argument (10.0).
  const seatsModel = (title) => {
    const { id, model } = openBlank(title);
    addDefinition('custom-type-definition', id, 'CourseId', { schema: { type: 'string' }, isTag: true });
    addDefinition('custom-type-definition', id, 'StudentId', { schema: { type: 'string' }, isTag: true });
    const prop = (name, propertyType) => ({ name, propertyType, isOptional: false, isList: false });
    addTaggedEvent(id, 'Subscribed', { properties: [prop('courseId', 'CourseId'), prop('studentId', 'StudentId')] });
    const course = [{ name: 'courseId', tagType: 'CourseId' }];
    addDefinition('projection-definition', id, 'Free', {
      tags: course, valueType: 'integer', isList: false, initialValue: 3,
      handlers: [{ event: 'Subscribed', operation: 'decrement', value: 1 }],
    });
    addDefinition('projection-definition', id, 'HasSeats', {
      tags: course, arguments: [{ name: 'seats', propertyType: 'integer' }], valueType: 'boolean', isList: false,
      derived: { leftHandSide: { projection: 'Free', tags: { courseId: { parameterName: 'courseId' } } },
        predicate: 'greaterThanOrEquals', rightHandSide: { parameterName: 'seats' } },
    });
    const subscribe = (title) => ({ type: 'Subscribed', data: { courseId: 'c1', studentId: title } });
    return { id, model, prop, course, subscribe };
  };

  check('a side may be one of its own parameters, as the read gave it', () => {
    const { model, subscribe } = seatsModel('Seats');
    const has = (log, seats) => foldProjection(model(), log, 'HasSeats', { tags: { courseId: 'c1' }, args: { seats } });
    eq(has([], 3), true, 'three free, three asked');
    eq(has([subscribe('s1')], 3), false, 'two free, three asked');
    eq(has([subscribe('s1')], 2), true, 'the argument is the read\'s to give');
    eq(advisedOtherwise(model()), [], 'advisory-clean');
  });

  check('a command reads it with an argument from its payload, and its boundary is the operand\'s', () => {
    const { id, model, prop, subscribe } = seatsModel('Seats from a command');
    addDefinition('command-definition', id, 'Book', {
      properties: [prop('courseId', 'CourseId'), prop('seats', 'integer')],
      conditions: [{
        leftHandSide: { projection: 'HasSeats', tags: { courseId: { parameterName: 'courseId' } },
          arguments: { seats: { parameterName: 'seats' } } },
        predicate: 'isTrue', rejection: 'Not enough seats',
      }],
      publishes: [],
    });
    eq(sandbox.modelAdvisories(model()).filter((a) => a.kind === 'projection-definition'), [], 'advisory-clean');
    const log = [subscribe('s1'), subscribe('s2')];
    eq(evaluateCommand(model(), log, 'Book', { courseId: 'c1', seats: 1 }).outcome, 'published', 'one is left');
    eq(evaluateCommand(model(), log, 'Book', { courseId: 'c1', seats: 2 }).outcome, 'rejected', 'two are not');
    const dcb = sandbox.deriveDcb(model(), model()['command-definitions'].Book);
    eq(dcb.items.map((item) => [item.via, item.tags, item.types]),
      [['Free', ['CourseId:{courseId}'], ['Subscribed']]], 'the argument narrows nothing');
  });

  check('an argument passes on – as an operand\'s argument, or as its tag', () => {
    const { id, model, course, subscribe } = seatsModel('Passed on');
    addDefinition('projection-definition', id, 'FreeAfter', {
      tags: course, arguments: [{ name: 'taken', propertyType: 'integer' }], valueType: 'integer', isList: false,
      derived: { leftHandSide: { projection: 'Free', tags: { courseId: { parameterName: 'courseId' } } },
        operator: 'subtract', rightHandSide: { parameterName: 'taken' } },
    });
    addDefinition('projection-definition', id, 'FreeAfterTwice', {
      tags: course, arguments: [{ name: 'each', propertyType: 'integer' }], valueType: 'integer', isList: false,
      derived: { leftHandSide: { projection: 'FreeAfter', tags: { courseId: { parameterName: 'courseId' } },
        arguments: { taken: { parameterName: 'each' } } }, operator: 'subtract', rightHandSide: { parameterName: 'each' } },
    });
    addDefinition('projection-definition', id, 'Subscribed', {
      tags: [...course, { name: 'studentId', tagType: 'StudentId' }], valueType: 'boolean', isList: false, initialValue: false,
      handlers: [{ event: 'Subscribed', operation: 'set', value: true }],
    });
    // The student is a value of a tag type taken as an argument: this
    // projection is kept per course, and what it asks about one
    // student is the operand's to narrow.
    addDefinition('projection-definition', id, 'IsSubscribed', {
      tags: course, arguments: [{ name: 'studentId', propertyType: 'StudentId' }], valueType: 'boolean', isList: false,
      derived: { leftHandSide: { projection: 'Subscribed', tags: {
        courseId: { parameterName: 'courseId' }, studentId: { parameterName: 'studentId' } } },
      predicate: 'equals', rightHandSide: true },
    });
    eq(advisedOtherwise(model()).map((a) => a.message), [], 'advisory-clean');
    eq(foldProjection(model(), [], 'FreeAfterTwice', { tags: { courseId: 'c1' }, args: { each: 1 } }), 1, 'passed on and computed with');
    const is = (studentId) => foldProjection(model(), [subscribe('s1')], 'IsSubscribed',
      { tags: { courseId: 'c1' }, args: { studentId } });
    eq([is('s1'), is('s2')], [true, false], 'the argument narrowed the operand\'s read');

    addDefinition('command-definition', id, 'Check', {
      properties: [{ name: 'courseId', propertyType: 'CourseId', isOptional: false, isList: false },
        { name: 'studentId', propertyType: 'StudentId', isOptional: false, isList: false }],
      conditions: [{
        leftHandSide: { projection: 'IsSubscribed', tags: { courseId: { parameterName: 'courseId' } },
          arguments: { studentId: { parameterName: 'studentId' } } },
        predicate: 'isFalse', rejection: 'Already subscribed',
      }],
      publishes: [],
    });
    const dcb = sandbox.deriveDcb(model(), model()['command-definitions'].Check);
    eq(dcb.items.map((item) => item.tags), [['CourseId:{courseId}', 'StudentId:{studentId}']],
      'the operand\'s query carries the tag its argument gave');
  });

  check('a parameter that is not there, or not of the kind it meets, is an advisory', () => {
    const { id, model, course } = seatsModel('Wrong parameters');
    const advice = (name) => sandbox.modelAdvisories(model()).filter((a) => a.name === name).map((a) => a.message).join('; ');
    const derive = (name, body) => addDefinition('projection-definition', id, name, {
      tags: course, valueType: 'boolean', isList: false, ...body,
    });
    const free = { projection: 'Free', tags: { courseId: { parameterName: 'courseId' } } };
    derive('Unknown', { derived: { leftHandSide: free, predicate: 'equals', rightHandSide: { parameterName: 'seats' } } });
    eq(/none of Unknown's own parameters/.test(advice('Unknown')), true, advice('Unknown'));
    derive('Mismatched', {
      arguments: [{ name: 'title', propertyType: 'string' }],
      derived: { leftHandSide: free, predicate: 'lessThan', rightHandSide: { parameterName: 'title' } },
    });
    eq(/no values of one kind/.test(advice('Mismatched')), true, advice('Mismatched'));
    addDefinition('projection-definition', id, 'Declared', {
      tags: course, arguments: [{ name: 'seats', propertyType: 'integer' }], valueType: 'integer', isList: false,
      initialValue: 0, handlers: [],
    });
    eq(/nothing uses them/.test(advice('Declared')), true, advice('Declared'));
  });

  check('renaming an argument moves every read of it, and its own predicate\'s reference', () => {
    const { id, model, prop } = seatsModel('Renamed');
    addDefinition('command-definition', id, 'Book', {
      properties: [prop('courseId', 'CourseId'), prop('seats', 'integer')],
      conditions: [{
        leftHandSide: { projection: 'HasSeats', tags: { courseId: { parameterName: 'courseId' } },
          arguments: { seats: { parameterName: 'seats' } } },
        predicate: 'isTrue', rejection: 'Not enough seats',
      }],
      publishes: [],
    });
    sandbox.renameMember('projection-definition', id, 'HasSeats', 'argument', 'seats', 'wanted');
    const body = model()['projection-definitions'].HasSeats;
    eq(body.arguments, [{ name: 'wanted', propertyType: 'integer' }], 'the declaration');
    eq(body.derived.rightHandSide, { parameterName: 'wanted' }, 'its own side');
    eq(lists(model()['command-definitions'].Book).conditions[0].leftHandSide.arguments,
      { wanted: { parameterName: 'seats' } }, 'the command\'s read, keyed by the new name');
  });

  check('the tag toggle moves a parameter, and every read\'s value, between tags and arguments', () => {
    const { id, model, prop, subscribe } = seatsModel('Toggled');
    addDefinition('projection-definition', id, 'IsSubscribed', {
      tags: [{ name: 'courseId', tagType: 'CourseId' }, { name: 'studentId', tagType: 'StudentId' }],
      valueType: 'boolean', isList: false, initialValue: false,
      handlers: [{ event: 'Subscribed', operation: 'set', value: true }],
    });
    addDefinition('projection-definition', id, 'NotSubscribed', {
      tags: [{ name: 'courseId', tagType: 'CourseId' }, { name: 'studentId', tagType: 'StudentId' }],
      valueType: 'boolean', isList: false,
      derived: { leftHandSide: { projection: 'IsSubscribed', tags: {
        courseId: { parameterName: 'courseId' }, studentId: { parameterName: 'studentId' } } },
      predicate: 'equals', rightHandSide: false },
    });
    addDefinition('command-definition', id, 'Subscribe', {
      properties: [prop('courseId', 'CourseId'), prop('studentId', 'StudentId')],
      conditions: [{
        leftHandSide: { projection: 'NotSubscribed', tags: { courseId: { parameterName: 'courseId' },
          studentId: { tagType: 'StudentId', tagValue: 's1' } } },
        predicate: 'isTrue', rejection: 'Already subscribed',
      }],
      publishes: [{ name: 'Subscribed', parameters: { courseId: { parameterName: 'courseId' }, studentId: { parameterName: 'studentId' } } }],
    });
    sandbox.setProjectionParameterIsTag(id, 'NotSubscribed', 'studentId', false);
    const body = model()['projection-definitions'].NotSubscribed;
    eq([body.tags, body.arguments], [[{ name: 'courseId', tagType: 'CourseId' }], [{ name: 'studentId', propertyType: 'StudentId' }]],
      'an argument now, first among them');
    const read = lists(model()['command-definitions'].Subscribe).conditions[0].leftHandSide;
    eq([read.tags, read.arguments], [{ courseId: { parameterName: 'courseId' } }, { studentId: 's1' }],
      'the read gives it as an argument, as a bare literal');
    eq(sandbox.modelAdvisories(model()).map((a) => a.message), [], 'advisory-clean');
    eq(evaluateCommand(model(), [subscribe('s1')], 'Subscribe', { courseId: 'c1', studentId: 's1' }).outcome,
      'rejected', 'and it reads the same');

    sandbox.setProjectionParameterIsTag(id, 'NotSubscribed', 'studentId', true);
    const back = lists(model()['command-definitions'].Subscribe).conditions[0].leftHandSide;
    eq([back.tags, back.arguments], [{ courseId: { parameterName: 'courseId' }, studentId: { tagType: 'StudentId', tagValue: 's1' } }, undefined],
      'and back, the literal typed again');
    eq(model()['projection-definitions'].NotSubscribed.arguments, undefined, 'no empty list left behind');
  });

  check('the shipped model is advisory-clean and its scenarios hold', () => {
    const model = build(HOURS);
    eq(sandbox.modelAdvisories(model), [], 'no advisories');
    for (const scenario of Object.values(model['scenario-definitions'])) {
      eq(sandbox.runScenario(model, scenario).status, 'current', scenario.name);
    }
    for (const scenario of Object.values(model['projection-scenario-definitions'])) {
      eq(sandbox.runProjectionScenario(model, scenario).status, 'current', scenario.name);
    }
  });

  const advises = (pattern, what, edit) => check(what, () => {
    const { id, model } = open_(HOURS);
    const body = deepClone(model()['projection-definitions'].DeveloperRemainingHoursForWeek);
    edit(body);
    updateDefinition('projection-definition', id, 'DeveloperRemainingHoursForWeek', body);
    const found = sandbox.modelAdvisories(model())
      .filter((a) => a.name === 'DeveloperRemainingHoursForWeek').map((a) => a.message).join('; ');
    eq(pattern.test(found), true, `the advisory says so: ${found}`);
  });
  advises(/not a single number/, 'a computation over something that is no number is an advisory', (body) => {
    body.derived.rightHandSide = 'eight';
  });
  advises(/computes a number, but holds an integer/, 'a number held as an integer is an advisory', (body) => {
    body.derived.rightHandSide = 1.5;
  });
  advises(/computes an integer, but holds a boolean/, 'a computation held as a boolean is an advisory', (body) => {
    body.valueType = 'boolean';
  });
  advises(/negates a computation/, 'negating a computation is an advisory', (body) => {
    body.derived.negate = true;
  });
  advises(/both a predicate and an operator/, 'a predicate beside an operator is an advisory', (body) => {
    body.derived.predicate = 'equals';
  });
  advises(/not an operator/, 'an unknown operator is an advisory', (body) => {
    body.derived.operator = 'divide';
  });

  check('a computation survives an export and an import', () => {
    const model = build(HOURS);
    const { modelId } = importModelFromEnvelope(buildShareEnvelope(model, []));
    eq(sandbox.projectState()[modelId]['projection-definitions'].DeveloperRemainingHoursForWeek.derived.operator,
      'subtract', 'the operator is carried');
  });
}

// ---------------------------------------------------------------
// Tags are what an event lists (8.0) – a tag-typed value left off the
// list is an ordinary value, an event with no list carries none, and
// the advisories say both rather than anything being implied.
// ---------------------------------------------------------------
{
  const blank = () => {
    const { id, model } = openBlank('Tags');
    addDefinition('custom-type-definition', id, 'CourseId', { schema: { type: 'string' }, isTag: true });
    addDefinition('custom-type-definition', id, 'ProductId', { schema: { type: 'string' }, isTag: true });
    addDefinition('custom-type-definition', id, 'Line', {
      properties: [{ name: 'productId', propertyType: 'ProductId' }, { name: 'qty', propertyType: 'integer' }],
    });
    return { id, model };
  };
  const prop = (name, type, isList = false) => ({ name, propertyType: type, isOptional: false, isList });
  const advised = (model, name) => advisedOtherwise(model)
    .filter((a) => a.kind === 'event-definition' && a.name === name).map((a) => a.message);

  check('an event carries the tags it lists, and only those', () => {
    const { id, model } = blank();
    addDefinition('event-definition', id, 'Untagged', { properties: [prop('courseId', 'CourseId')] });
    addDefinition('event-definition', id, 'Tagged', { properties: [prop('courseId', 'CourseId')], tags: ['courseId'] });
    eq(tagsOfEvent(model(), 'Untagged', { courseId: 'c1' }), [], 'a tag-typed value off the list is not a tag');
    eq(tagsOfEvent(model(), 'Tagged', { courseId: 'c1' }), ['CourseId:c1'], 'one on it is');
  });

  check('a record field is listed by path, one tag per element', () => {
    const { id, model } = blank();
    addDefinition('event-definition', id, 'Ordered', {
      properties: [prop('lines', 'Line', true)], tags: ['lines.productId'],
    });
    eq(tagsOfEvent(model(), 'Ordered', { lines: [{ productId: 'p1', qty: 1 }, { productId: 'p2', qty: 3 }] }),
      ['ProductId:p1', 'ProductId:p2'], 'per element');
  });

  check('the advisories say what is untagged, unlisted, or not a tag', () => {
    const { id, model } = blank();
    addDefinition('event-definition', id, 'Bare', { properties: [prop('courseId', 'CourseId')] });
    addDefinition('event-definition', id, 'Odd', {
      properties: [prop('courseId', 'CourseId'), prop('note', 'string'), prop('line', 'Line')],
      tags: ['courseId', 'courseId', 'note', 'ghost', 'line'],
    });
    const bare = advised(model(), 'Bare');
    eq(bare.some((m) => /Carries no tags/.test(m)), true, 'no tags at all');
    eq(bare.some((m) => /"courseId" is of a tag type but not one of this event's tags/.test(m)), true, 'and what it could list');
    const odd = advised(model(), 'Odd');
    eq(odd.some((m) => /listed twice/.test(m)), true, 'a duplicate');
    eq(odd.some((m) => /"note" is not of a tag type/.test(m)), true, 'a plain value');
    eq(odd.some((m) => /"ghost" names no property/.test(m)), true, 'a missing property');
    eq(odd.some((m) => /"line" is a record – name its tag field \(line\.productId\)/.test(m)), true, 'a record, whole');
    eq(odd.some((m) => /"line\.productId" is of a tag type but not one/.test(m)), true, 'and its field, unlisted');
  });

  check('a tags list that is not a list of paths is refused at the write path', () => {
    const { id } = blank();
    let refused = null;
    try { addDefinition('event-definition', id, 'Bad', { properties: [], tags: [{ path: 'x' }] }); } catch (e) { refused = e.message; }
    eq(/must be a list of property paths/.test(refused || ''), true, 'structure, not semantics');
  });

  check('renaming a property or a record field moves the tag path with it', () => {
    const { id, model } = blank();
    addDefinition('event-definition', id, 'Ordered', {
      properties: [prop('courseId', 'CourseId'), prop('lines', 'Line', true)], tags: ['courseId', 'lines.productId'],
    });
    renameMember('event-definition', id, 'Ordered', 'property', 'courseId', 'course');
    renameMember('event-definition', id, 'Ordered', 'property', 'lines', 'items');
    renameMember('custom-type-definition', id, 'Line', 'field', 'productId', 'product');
    eq(model()['event-definitions'].Ordered.tags, ['course', 'items.product'], 'both paths followed');
    eq(advised(model(), 'Ordered'), [], 'and still mean what they did');
  });

  check('a page edit lists a new tag-typed value and drops a path it emptied', () => {
    const { id, model } = blank();
    addDefinition('event-definition', id, 'E', { properties: [prop('courseId', 'CourseId')], tags: [] });
    const previous = model()['event-definitions'].E;
    const added = sandbox.withEditedTags(model(), previous,
      { ...previous, properties: [...previous.properties, prop('productId', 'ProductId')] });
    eq(added.tags, ['productId'], 'the new one listed, the deliberately unlisted one left alone');
    const tagged = { properties: [prop('courseId', 'CourseId')], tags: ['courseId'] };
    eq(sandbox.withEditedTags(model(), tagged, { properties: [], tags: ['courseId'] }).tags, [], 'removed with its property');
    eq(sandbox.withEditedTags(model(), tagged, { properties: [prop('courseId', 'string')], tags: ['courseId'] }).tags,
      [], 'and with its tag type');
  });
}

// ---------------------------------------------------------------
// A projection declares the tags it is read by (8.0), each named and
// typed, and a read gives a value for each – of the declared type,
// which is the tag's key.
// ---------------------------------------------------------------
{
  check('a projection is read by the tags it declares, and only by them', () => {
    const model = build(SIMPLE);
    const log = [];
    drive(model, log, 'DefineCourse', { courseId: 'c1', capacity: 5 });
    drive(model, log, 'DefineCourse', { courseId: 'c2', capacity: 5 });
    drive(model, log, 'RegisterStudent', { studentId: 's1' });
    drive(model, log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' });
    drive(model, log, 'SubscribeStudentToCourse', { courseId: 'c2', studentId: 's1' });
    eq(foldProjection(model, log, 'CourseSubscriptionCount', { tags: { courseId: 'c1' } }), 1, 'per course');
    eq(foldProjection(model, log, 'StudentSubscriptionCount', { tags: { studentId: 's1' } }), 2, 'per student, its own fold');
    let message = '';
    try { foldProjection(model, log, 'CourseSubscriptionCount', {}); } catch (error) { message = error.message; }
    eq(message, 'Projection "CourseSubscriptionCount" was read without a value for its "courseId" tag.', 'a tag left out');
  });

  check('renaming a projection\'s tag moves every read keyed by it', () => {
    const { id, model } = open_(PREDEFINED_INDEX('content-decisions-derived'));
    renameMember('projection-definition', id, 'DocumentCurrentText', 'tag', 'documentId', 'docId');
    eq(model()['projection-definitions'].DocumentCurrentText.tags, [{ name: 'docId', tagType: 'DocumentId' }], 'declared');
    eq(lists(model()['command-definitions'].UpdateText).conditions[1].leftHandSide.tags,
      { docId: { parameterName: 'docId' } }, 'a read in place');
    eq(model()['projection-definitions'].DocumentHasPendingChanges.derived.leftHandSide.tags,
      { docId: { parameterName: 'documentId' } }, 'a derived operand, which still passes its own tag on');
    renameMember('projection-definition', id, 'DocumentHasPendingChanges', 'tag', 'documentId', 'doc');
    eq(model()['projection-definitions'].DocumentHasPendingChanges.derived.rightHandSide.tags,
      { documentId: { parameterName: 'doc' } }, 'and an owner\'s rename reaches what its operands are given');
    eq(sandbox.modelAdvisories(model()), [], 'nothing left dangling');
  });

  check('a group read over a list says each, or is advised and refused', () => {
    const { id, model } = openSchedules();
    const body = lists(model()['command-definitions'].SubscribeStudentToCourse);
    body.boundary.find((b) => b.alias === 'others').tags.courseId = { alias: 'student', property: 'subscribedCourseIds' };
    updateDefinition('command-definition', id, 'SubscribeStudentToCourse', body);
    const found = sandbox.modelAdvisories(model()).map((a) => a.message);
    eq(found.some((m) => /"each student\.subscribedCourseIds" reads it once per element/.test(m)), true, found.join('; '));
    const log = [];
    drive(model(), log, 'DefineCourse', { courseId: 'c1', capacity: 9, slots: [] });
    drive(model(), log, 'RegisterStudent', { studentId: 's1' });
    let message = '';
    try { evaluateCommand(model(), log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' }); }
    catch (error) { message = error.message; }
    eq(/holds many – Course\(each student\.subscribedCourseIds\)/.test(message), true, message);
  });

  check('a read by a tag literal folds what the literal names', () => {
    const { id, model } = open_(SEQUENCE);
    const body = lists(model()['command-definitions'].ChangeCourseCapacity);
    body.boundary.push({ alias: 'first', projection: 'CourseCapacity', tags: { courseId: { tagType: 'CourseId', tagValue: 'c1' } } });
    body.conditions.push({ leftHandSide: { alias: 'first' }, predicate: 'greaterThan', rightHandSide: 0, rejection: 'The first course has no seats' });
    updateDefinition('command-definition', id, 'ChangeCourseCapacity', body);
    const log = [];
    drive(model(), log, 'DefineCourse', { capacity: 5 });
    drive(model(), log, 'DefineCourse', { capacity: 7 });
    const result = evaluateCommand(model(), log, 'ChangeCourseCapacity', { courseId: 'c2', newCapacity: 9 });
    eq(result.outcome, 'published', 'it ran');
    eq(result.reads.first, {
      kind: 'projection', projection: 'CourseCapacity',
      tags: [{ name: 'courseId', type: 'CourseId', value: 'c1' }], arguments: {}, value: 5,
    }, 'the course the literal names, and the tag it was read by');
    eq(sandbox.deriveDcb(model(), body).items.find((i) => i.alias === 'first').tags, ['CourseId:c1'],
      'and the query says so');
  });

  check('a read by a value of another type, by an untyped literal or unnamed is advised – and a run refuses it', () => {
    const { id, model } = open_(SIMPLE);
    const body = lists(model()['command-definitions'].ChangeCourseCapacity);
    body.boundary.push({ alias: 'odd', projection: 'CourseCapacity', tags: { courseId: { parameterName: 'newCapacity' } } });
    // First, since reads are lazy: a read behind a rule that refuses is
    // never made.
    body.conditions.unshift({ leftHandSide: { alias: 'odd' }, predicate: 'greaterThan', rightHandSide: 0, rejection: 'Odd' });
    updateDefinition('command-definition', id, 'ChangeCourseCapacity', body);
    const advised = () => sandbox.modelAdvisories(model()).filter((a) => a.name === 'ChangeCourseCapacity').map((a) => a.message);
    let found = advised();
    eq(found.some((m) => /newCapacity, an integer – but its "courseId" tag is a CourseId/.test(m)), true, found.join('; '));
    let message = '';
    try { evaluateCommand(model(), [], 'ChangeCourseCapacity', { courseId: 'c1', newCapacity: 3 }); } catch (error) { message = error.message; }
    eq(/is tagged by newCapacity, an integer – but CourseCapacity's "courseId" tag is a CourseId/.test(message), true,
      'the run refuses to fold the wrong instance: ' + message);
    body.boundary[body.boundary.length - 1].tags = { courseId: 'c1' };
    updateDefinition('command-definition', id, 'ChangeCourseCapacity', body);
    found = advised();
    eq(found.some((m) => /which says no tag type – write the literal with its type, CourseId\("c1"\)/.test(m)), true, found.join('; '));
    body.boundary[body.boundary.length - 1].tags = [{ parameterName: 'courseId' }];
    updateDefinition('command-definition', id, 'ChangeCourseCapacity', body);
    found = advised();
    eq(found.some((m) => /with tags that are not named/.test(m)), true, found.join('; '));
  });
}

// ---------------------------------------------------------------
// A defective model evaluates to an error, never to a crash: the
// scenario runners are called while the page renders, so anything
// that escapes them as a TypeError takes the page down with it.
// ---------------------------------------------------------------
{
  check('a null entry among an event\'s or a command\'s properties is skipped', () => {
    const { id, model } = openCounter();
    const event = model()['event-definitions'].Ticked;
    updateDefinition('event-definition', id, 'Ticked', { ...event, properties: [null, ...event.properties] });
    const command = model()['command-definitions'].Tick;
    updateDefinition('command-definition', id, 'Tick', { ...command, properties: [null, ...command.properties] });
    eq(evaluateCommand(model(), [], 'Tick', { counterId: 'x1' }).outcome, 'published', 'evaluates');
    eq(foldProjection(model(), [{ type: 'Ticked', data: { counterId: 'x1' } }], 'Counter.total', { tags: { counterId: 'x1' } }),
      1, 'folds');
    eq(runScenario(model(), {
      given: [{ event: 'Ticked', data: { counterId: 'x1' } }], command: 'Tick',
      when: { arguments: { counterId: 'x1' } }, then: null,
    }).status, 'drifted', 'and a scenario runs');
  });

  check('anything unforeseen in a scenario run is that scenario\'s error, not the page\'s', () => {
    const { model } = openCounter();
    const broken = deepClone(model());
    // A shape the write path would never let through, standing in for
    // whatever a defect the point fixes do not foresee looks like.
    broken['command-definitions'].Tick.boundary = 7;
    const run = runScenario(broken, { given: [], command: 'Tick', when: { arguments: { counterId: 'x1' } }, then: null });
    eq(run.status, 'broken', 'broken, not thrown');
    eq(typeof run.reason, 'string', 'with a reason');
    broken['group-definitions'].Counter.projections[0].handlers = 7;
    const projected = runProjectionScenario(broken, { given: [], projection: 'Counter.total', tags: { counterId: { tagValue: 'x1' } }, then: 0 });
    eq(projected.status, 'broken', 'a projection scenario too');
  });
}

// ---------------------------------------------------------------
// Names are looked up as a model's own, never through Object's
// prototype: `constructor`, `toString` and `hasOwnProperty` are names
// an author may write, and what an empty object inherits under them
// is not a value anyone supplied.
// ---------------------------------------------------------------
{
  check('a required argument named like a prototype key is still required', () => {
    const { id, model } = openCounter();
    addTaggedEvent(id, 'Built', {
      properties: [{ name: 'constructor', propertyType: 'string', isOptional: false, isList: false }],
    });
    addDefinition('command-definition', id, 'Build', {
      properties: [{ name: 'constructor', propertyType: 'string', isOptional: false, isList: false }],
      boundary: [], conditions: [],
      publishes: [{ name: 'Built', parameters: { constructor: { parameterName: 'constructor' } } }],
    });
    let message = '';
    try { evaluateCommand(model(), [], 'Build', {}); } catch (error) { message = error.message; }
    eq(message, '"Build" needs a value for "constructor".', 'not supplied by Object');
    eq(evaluateCommand(model(), [], 'Build', { constructor: 'Ada' }).events[0].data, { constructor: 'Ada' },
      'and published when it is supplied');
  });

  check('a command or a Given event named like a prototype key is not in the model', () => {
    const { model } = openCounter();
    let message = '';
    try { evaluateCommand(model(), [], 'hasOwnProperty', {}); } catch (error) { message = error.message; }
    eq(message, 'This model has no command "hasOwnProperty".', 'no such command');
    const run = runScenario(model(), {
      given: [{ event: 'toString', data: {} }], command: 'Tick',
      when: { arguments: { counterId: 'x1' } }, then: null,
    });
    eq(run.status, 'broken', 'a Given naming no event is broken, not drifted');
  });

  check('an event without a field reads nothing there, whatever the field is called', () => {
    const { id, model } = openCounter();
    addDefinition('projection-definition', id, 'LastMaker', {
      valueType: 'string', isList: false, initialValue: null,
      handlers: [{ event: 'Ticked', operation: 'set', value: { eventProperty: 'constructor' } }],
    });
    eq(typeof foldProjection(model(), [{ type: 'Ticked', data: { counterId: 'x1' } }], 'LastMaker', {}), 'undefined',
      'what any absent field reads as, not Object');
  });
}

// ---------------------------------------------------------------
// The log grows with every edit and lives in the browser's storage,
// whose quota the site shares. Past a size it compacts itself – the
// history up to the floor folded into what it built – and a full
// storage makes room the same way before it refuses anything.
// ---------------------------------------------------------------
{
  const quotaAbove = (chars) => {
    const setItem = sandbox.localStorage.setItem;
    sandbox.localStorage.setItem = (key, value) => {
      if (String(value).length <= chars) return setItem(key, value);
      const error = new Error('quota'); error.name = 'QuotaExceededError'; throw error;
    };
    return () => { sandbox.localStorage.setItem = setItem; };
  };
  const definitionCount = (model) => Object.values(sandbox.DEF_COLLECTIONS)
    .reduce((n, collection) => n + Object.keys(model[collection]).length, 0);

  check('past the threshold the log compacts itself, and every model stays as it is', () => {
    const { id } = open_(GROUPED);
    const doomed = createDcbModel('Doomed');
    sandbox.deleteDcbModel(doomed);
    renameDefinition('event-definition', id, 'CourseDefined', 'CourseCreated');
    const before = JSON.stringify(sandbox.projectState());
    const length = sandbox.loadEvents().length;
    sandbox.setLogCompactionThreshold(1);
    try {
      renameDefinition('event-definition', id, 'CourseCreated', 'CourseDefined');
    } finally {
      sandbox.setLogCompactionThreshold(1000 * 1000);
    }
    const model = sandbox.projectState()[id];
    eq('CourseDefined' in model['event-definitions'], true, 'the edit landed');
    eq(JSON.stringify(sandbox.projectState()), before.split('CourseCreated').join('CourseDefined'), 'the same models');
    eq(sandbox.loadEvents().length, 1 + definitionCount(model), 'a creation and one add per definition');
    eq(sandbox.loadEvents().length < length, true, 'shorter than the history it replaced');
    eq(sandbox.loadEvents().map((e) => e.sequence), sandbox.loadEvents().map((_, i) => i), 'numbered afresh');
  });

  check('compaction keeps a model\'s description', () => {
    const { id } = open_(GROUPED);
    sandbox.describeDcbModel(id, 'Courses and students.');
    sandbox.setLogCompactionThreshold(1);
    try {
      renameDefinition('event-definition', id, 'CourseDefined', 'CourseCreated');
    } finally {
      sandbox.setLogCompactionThreshold(1000 * 1000);
    }
    eq(sandbox.projectState()[id].description, 'Courses and students.', 'still described');
  });

  check('compaction keeps the events from the floor on, as they were, and says how far they moved', () => {
    const { id } = open_(GROUPED);
    renameDefinition('event-definition', id, 'CourseDefined', 'CourseCreated');
    const floor = sandbox.loadEvents().length;
    renameDefinition('event-definition', id, 'CourseCreated', 'CourseOpened');
    const kept = sandbox.loadEvents().slice(floor);
    let told = null;
    sandbox.onCompact((compacted) => { told = compacted; });
    sandbox.setCompactionFloor(() => floor);
    sandbox.setLogCompactionThreshold(1);
    try {
      renameDefinition('event-definition', id, 'CourseOpened', 'CourseDefined');
    } finally {
      sandbox.setLogCompactionThreshold(1000 * 1000);
      sandbox.setCompactionFloor((events) => events.length);
    }
    const events = sandbox.loadEvents();
    eq(told !== null && told.dropped, false, 'told, and nothing dropped');
    const moved = events.slice(floor + told.shift, floor + told.shift + kept.length);
    eq(moved.map((e) => [e.type, e.data]), kept.map((e) => [e.type, e.data]), 'the kept events, moved by shift');
    eq('CourseDefined' in sandbox.projectState()[id]['event-definitions'], true, 'and the state they build');
  });

  check('a full storage compacts and tries again before refusing', () => {
    const { id, model } = open_(GROUPED);
    // History worth folding: four renames that end where they started.
    const names = ['CourseDefined', 'CourseCreated', 'CourseOpened', 'CourseStarted', 'CourseDefined'];
    names.slice(1).forEach((name, i) => renameDefinition('event-definition', id, names[i], name));
    // Room for the log as it is, not for one more event on top of it.
    const size = (sandbox.localStorage.getItem(sandbox.EVENT_LOG_KEY) || '').length;
    const restore = quotaAbove(size);
    try {
      renameDefinition('event-definition', id, 'CourseDefined', 'CourseCreated');
    } finally {
      restore();
    }
    eq('CourseCreated' in model()['event-definitions'], true, 'the edit landed, in the room compaction made');
  });

  check('a change that does not fit even compacted is refused, and nothing is written', () => {
    const { id, model } = open_(GROUPED);
    const length = sandbox.loadEvents().length;
    const restore = quotaAbove(0);
    let caught;
    try { renameDefinition('event-definition', id, 'CourseDefined', 'CourseCreated'); } catch (error) { caught = error; } finally { restore(); }
    eq(caught && caught.name, 'StorageFullError', 'a domain error of its own');
    eq(caught instanceof sandbox.DomainError, true, 'shown like any refusal');
    eq(sandbox.loadEvents().length, length, 'nothing written');
    eq('CourseDefined' in model()['event-definitions'], true, 'nothing changed');
  });
}

// ---------------------------------------------------------------
// A fan-out over a long log: each instance is a read, and a read must
// not cost a pass over every event's tags. The sandbox evaluates on
// every repaint, scrubbing included.
// ---------------------------------------------------------------
{
  const pricing = PREDEFINED_INDEX('pricing-simple');

  check('two hundred fanned reads over five thousand events do not rescan the log per read', () => {
    const model = build(pricing);
    const log = [];
    for (let i = 0; i < 200; i++) log.push({ type: 'ProductDefined', data: { productId: 'p' + i, price: 1 } });
    for (let i = 0; i < 4800; i++) {
      log.push({ type: 'ProductPriceChanged', data: { productId: 'p' + (i % 200), newPrice: 2 + (i % 7) } });
    }
    const items = [];
    for (let i = 0; i < 200; i++) items.push({ productId: 'p' + i, price: 2 + ((4600 + i) % 7) });
    const started = Date.now();
    const result = evaluateCommand(model, log, 'OrderProducts', { orderId: 'o1', items });
    const took = Date.now() - started;
    eq(result.outcome, 'published', 'every price read right');
    // Seconds before the tags were cached and indexed; a bound loose
    // enough for a slow CI machine.
    eq(took < 1500, true, `took ${took} ms`);
  });

  check('a log appended to in place is read whole on the next fold', () => {
    const model = build(pricing);
    const log = [{ type: 'ProductDefined', data: { productId: 'p1', price: 1 } }];
    eq(foldProjection(model, log, 'ProductCurrentPrice', { tags: { productId: 'p1' } }), 1, 'before');
    log.push({ type: 'ProductPriceChanged', data: { productId: 'p1', newPrice: 3 } });
    eq(foldProjection(model, log, 'ProductCurrentPrice', { tags: { productId: 'p1' } }), 3, 'after');
  });
}

// ---------------------------------------------------------------
// Small semantic edges: values that look like syntax somewhere else.
// ---------------------------------------------------------------
{
  check('a long digit run steps by exactly one', () => {
    eq(evSuccessor('inv-12345678901234567891'), 'inv-12345678901234567892', 'past 2^53');
    eq(evSuccessor('inv-99999999999999999999'), 'inv-100000000000000000000', 'carried');
    eq(evSuccessor('inv-009'), 'inv-010', 'width kept');
  });

  check('a tag value with a dollar sign is that value, not a replacement pattern', () => {
    eq(sandbox.renderTag({ name: 'CourseId', tagSchema: '{type}:{value}' }, "a$'"), "CourseId:a$'", '$\' kept');
    eq(sandbox.renderTag({ name: 'CourseId', tagSchema: '{type}:{value}' }, 'a$&b'), 'CourseId:a$&b', '$& kept');
    const model = build(GROUPED);
    const log = [];
    drive(model, log, 'DefineCourse', { courseId: 'a', capacity: 1 });
    eq(foldMember(model, log, 'Course', 'status', "a$'"), 'NonExistent', 'course a$\' is not course a');
  });
}

// ---------------------------------------------------------------
// Binding a projection that takes no tags is how a command with no
// conditions is strictly serialised (dcb-model.schema.json says so):
// its read is the append condition, and nothing else need consult it.
// ---------------------------------------------------------------
{
  check('a binding to a parameterless projection is kept, as the command\'s serialisation', () => {
    const { id, model } = openBlank('Serialised');
    addTaggedEvent(id, 'Ticked', { properties: [] });
    addDefinition('projection-definition', id, 'TickCount', {
      tags: [], valueType: 'integer', isList: false, initialValue: 0,
      handlers: [{ event: 'Ticked', operation: 'increment', value: 1 }],
    });
    addDefinition('command-definition', id, 'Tick', {
      properties: [], boundary: [{ alias: 'ticks', projection: 'TickCount' }], conditions: [],
      publishes: [{ name: 'Ticked', parameters: {} }],
    });
    const body = model()['command-definitions'].Tick;
    eq([...sandbox.bindingReferences(model(), body).get('ticks')], ['serialisation'], 'consulted as the serialisation');
    updateDefinition('command-definition', id, 'Tick', { ...body, properties: [] });
    eq(model()['command-definitions'].Tick.boundary.map((b) => b.alias), ['ticks'], 'not pruned by the next edit');
    eq(sandbox.modelAdvisories(model()).filter((a) => /nothing consults/.test(a.message)), [], 'and not advised against');
    eq(sandbox.deriveDcb(model(), model()['command-definitions'].Tick).items.some((item) => item.alias === 'ticks'), true,
      'the read is in the append condition');
  });
}

// The shipped models and the fixtures, whose scenarios cover plain,
// fanned-out and derived reads.
function modelsWithScenarios() {
  return [
    ...sandbox.PREDEFINED_MODELS.map((shipped, index) => ({ name: shipped.slug, model: build(index) })),
    ...require('fs').readdirSync(require('path').join(__dirname, '..', 'fixtures')).map((file) => {
      resetStore();
      const envelope = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'fixtures', file), 'utf8'));
      const imported = importModelFromEnvelope(envelope).modelId;
      return { name: file, model: sandbox.projectState()[imported] };
    }),
  ];
}

// ---------------------------------------------------------------
// A read port in place of the log: a runtime over a real event store
// hands the evaluator a function that answers a query per round, and
// must get the very outcome the log gives.
// ---------------------------------------------------------------
{
  // A store as the DCB specification describes one: an event matches
  // an item when its type is one of the item's and it carries all its
  // tags, and a query when it matches any of its items.
  const portOver = (model, log, calls) => (items) => {
    calls.push(items);
    return log.filter((event) => items.some((item) => item.types.includes(event.type)
      && item.tags.every((tag) => tagsOfEvent(model, event.type, event.data).includes(tag))));
  };

  // The outcome through a port, its calls, and the query it decided on.
  const sameThroughPort = (model, log, command, args, what) => {
    const outcome = (events) => {
      try { return evaluateCommand(model, events, command, args); } catch (e) { return { error: e.message }; }
    };
    const calls = [];
    const { query, ...through } = outcome(portOver(model, log, calls));
    eq(through, outcome(log), what);
    eq(calls.flat().every((item) => item.types.length > 0), true, `${what} – every item names its types`);
    return { calls, query };
  };

  check('every command scenario decides the same through a read port', () => {
    let compared = 0;
    for (const { name, model } of modelsWithScenarios()) {
      for (const scenario of Object.values(model['scenario-definitions'] || {})) {
        sameThroughPort(model, sandbox.scenarioLog(scenario), scenario.command,
          (scenario.when && scenario.when.arguments) || {}, `${name}: ${scenario.name}`);
        compared++;
      }
    }
    eq(compared > 40, true, `${compared} scenarios compared`);
  });

  check('a chained boundary reads by what the read it waits for answered', () => {
    const model = openSchedules().model();
    const log = [];
    drive(model, log, 'DefineCourse', { courseId: 'c1', capacity: 9, slots: ['2026-03-01T09'] });
    drive(model, log, 'DefineCourse', { courseId: 'c2', capacity: 9, slots: ['2026-03-01T11'] });
    drive(model, log, 'RegisterStudent', { studentId: 's1' });
    drive(model, log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' });
    drive(model, log, 'SubscribeStudentToCourse', { courseId: 'c2', studentId: 's1' });
    eq(sandbox.deriveRounds(model['command-definitions'].RescheduleCourse).length > 1, true, 'chained');
    const { calls, query } = sameThroughPort(model, log, 'RescheduleCourse', { courseId: 'c1', slots: ['2026-03-01T11'] },
      'rescheduling onto a subscriber\'s other course');
    // Without `excluding`, the subscribers' courses include c1 itself –
    // asked again for its slots, which the first call did not fetch.
    eq(calls.map((items) => items.map((item) => item.tags)), [
      [['CourseId:c1']],
      [['StudentId:s1']],
      [['CourseId:c1'], ['CourseId:c2']],
    ], 'one call per link of the chain, c2 known only from c1\'s subscribers');
  });

  check('reads that hang off the arguments alone are asked in one call, merged by their tags', () => {
    const model = build(PREDEFINED_INDEX('course-simple'));
    const log = [];
    drive(model, log, 'DefineCourse', { courseId: 'c1', capacity: 10 });
    drive(model, log, 'RegisterStudent', { studentId: 's1' });
    const { calls, query } = sameThroughPort(model, log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' },
      'subscribing');
    eq(calls.length, 1, 'one call');
    eq(calls[0].map((item) => item.tags), [['CourseId:c1'], ['StudentId:s1']], 'one item per tag set');
    eq(query, calls[0], 'and every item asked was read');
  });

  check('a command refused at its first rule still asked once for every rule', () => {
    const model = build(PREDEFINED_INDEX('course-simple'));
    const { calls } = sameThroughPort(model, [], 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' },
      'subscribing to no course');
    eq(calls.length, 1, 'one call');
    eq(calls[0].length, 2, 'both tag sets');
  });

  check('a fold that handles no event reads nothing', () => {
    const { id, model } = open_(GROUPED);
    addDefinition('projection-definition', id, 'Nothing', {
      tags: [], valueType: 'integer', isList: false, initialValue: 7, handlers: [],
    });
    const calls = [];
    eq(foldProjection(model(), portOver(model(), [], calls), 'Nothing', { tags: {}, args: {} }), 7, 'initial value');
    eq(calls, [], 'no query');
  });
}

// ---------------------------------------------------------------
// Through a store: the cycle around a decision – head, reads, the
// append and its condition – one attempt at a time.
// ---------------------------------------------------------------
{
  const { handleCommand, projectFromStore, memoryStore } = sandbox;
  const stored = (model, type, data) => ({ type, data, tags: tagsOfEvent(model, type, data) });
  const storeOf = (model, log) => memoryStore(log.map((e) => stored(model, e.type, e.data)));
  // A store that lets someone else append while it is read – the n-th
  // read calls `during(n)` after answering.
  const racing = (store, during) => {
    let reads = 0;
    return { ...store, read: (query) => { const answer = store.read(query); during(++reads); return answer; } };
  };
  const calls = (trace) => trace.map((entry) => entry.call || `restart:${entry.restart}`);

  check('every command scenario decides through a store as it does over the log', () => {
    let compared = 0;
    for (const { name, model } of modelsWithScenarios()) {
      for (const scenario of Object.values(model['scenario-definitions'] || {})) {
        const log = sandbox.scenarioLog(scenario);
        const args = (scenario.when && scenario.when.arguments) || {};
        let expected;
        try { expected = evaluateCommand(model, log, scenario.command, args); } catch (e) { expected = { error: e.message }; }
        const store = storeOf(model, log);
        const outcome = handleCommand(model, store, scenario.command, args);
        const what = `${name}: ${scenario.name}`;
        if (expected.error) {
          eq([outcome.outcome, outcome.message], ['error', expected.error], what);
        } else if (expected.outcome === 'rejected') {
          eq([outcome.outcome, outcome.failedRule], ['rejected', expected.failedRule], what);
        } else {
          eq([outcome.outcome, outcome.events.map(({ type, data }) => ({ type, data }))],
            ['published', expected.events.map(({ type, data }) => ({ type, data }))], what);
          eq(store.events.length, log.length + expected.events.length, `${what} – appended`);
        }
        compared++;
      }
    }
    eq(compared > 40, true, `${compared} scenarios compared`);
  });

  check('every command scenario asks the store as its plan says: head when chained, never a call too many', () => {
    let compared = 0;
    for (const { name, model } of modelsWithScenarios()) {
      for (const scenario of Object.values(model['scenario-definitions'] || {})) {
        const body = model['command-definitions'][scenario.command];
        if (!body) continue;
        const plan = sandbox.commandPlan(sandbox.boundarySummary(model, body));
        const trace = [];
        const outcome = handleCommand(model, storeOf(model, sandbox.scenarioLog(scenario)), scenario.command,
          (scenario.when && scenario.when.arguments) || {}, { trace });
        if (outcome.outcome === 'error') continue;
        const what = `${name}: ${scenario.name}`;
        const reads = trace.filter((entry) => entry.call === 'read').length;
        eq(trace.some((entry) => entry.restart), false, `${what} – no read the plan did not expect`);
        eq(trace.some((entry) => entry.call === 'head'), plan.after === 'head', `${what} – head exactly when the plan says`);
        eq(reads <= plan.calls.length, true, `${what} – ${reads} reads, ${plan.calls.length} planned`);
        if (outcome.outcome === 'published' && outcome.events.length && plan.calls.length) {
          const append = trace.find((entry) => entry.call === 'append');
          eq(!!append.condition, true, `${what} – a command that reads appends on a condition`);
        }
        compared++;
      }
    }
    eq(compared > 40, true, `${compared} scenarios compared`);
  });

  check('a query item names at least one type, or leaves types out to match any type', () => {
    const tagged = (type, tags) => ({ type, data: {}, tags });
    const store = sandbox.memoryStore([tagged('A', ['X:1']), tagged('B', ['X:1']), tagged('A', ['X:2'])]);
    eq(store.read([{ types: ['A'], tags: ['X:1'] }]).map((e) => e.position), [1], 'types given: one of them');
    eq(store.read([{ tags: ['X:1'] }]).map((e) => e.position), [1, 2], 'types left out: any type');
    let refused = null;
    try { store.read([{ types: [], tags: ['X:1'] }]); } catch (error) { refused = error.message; }
    eq(/empty types list matches nothing/.test(refused || ''), true, `an empty list is refused, not read as any type: ${refused}`);
    refused = null;
    try { store.append([tagged('A', [])], { failIfEventsMatch: [{ types: [], tags: [] }], after: 3 }); } catch (error) { refused = error.message; }
    eq(/empty types list/.test(refused || ''), true, 'in an append condition too');
    eq(store.events.length, 3, 'and nothing appended');
  });

  check('no plan, read or append condition ever carries an empty types list', () => {
    const empty = (item) => Array.isArray(item.types) && !item.types.length;
    let looked = 0;
    for (const { name, model } of modelsWithScenarios()) {
      for (const [command, body] of Object.entries(model['command-definitions'])) {
        const plan = sandbox.commandPlan(sandbox.boundarySummary(model, body));
        eq(plan.calls.flat().filter(empty), [], `${name}: ${command} – planned`);
        looked++;
      }
      for (const scenario of Object.values(model['scenario-definitions'] || {})) {
        const trace = [];
        handleCommand(model, storeOf(model, sandbox.scenarioLog(scenario)), scenario.command,
          (scenario.when && scenario.when.arguments) || {}, { trace });
        const items = trace.flatMap((entry) => (entry.call === 'read' ? entry.query
          : entry.call === 'append' && entry.condition ? entry.condition.failIfEventsMatch : []));
        eq(items.filter(empty), [], `${name}: ${scenario.name} – asked`);
        eq(trace.some((entry) => entry.failed), false, `${name}: ${scenario.name} – the store took every call`);
      }
    }
    eq(looked > 20, true, `${looked} commands planned`);
  });

  check('a group bound and read for nothing adds nothing to the query', () => {
    const { id, model } = openBlank('Bound for nothing');
    sandbox.createGroup(id, 'Counter', { name: 'counterId', tagType: 'CounterId' });
    addTaggedEvent(id, 'Ticked', {
      properties: [{ name: 'counterId', propertyType: 'CounterId', isOptional: false, isList: false }],
    });
    addDefinition('projection-definition', id, 'Counter.total', {
      valueType: 'integer', isList: false, initialValue: 0, handlers: [{ event: 'Ticked', operation: 'increment', value: 1 }],
    });
    // Bound, and nothing of it read: a group is a name, not a boundary,
    // so there is nothing to ask the store – an entity bound like this
    // used to read any type under its tag.
    addDefinition('command-definition', id, 'Tick', {
      properties: [{ name: 'counterId', propertyType: 'CounterId', isOptional: false, isList: false }],
      boundary: [{ alias: 'counter', group: 'Counter', tags: { counterId: { parameterName: 'counterId' } } }],
      conditions: [],
      publishes: [{ name: 'Ticked', parameters: { counterId: { parameterName: 'counterId' } } }],
    });
    eq(sandbox.commandPlan(sandbox.boundarySummary(model(), model()['command-definitions'].Tick)).calls, [], 'no call');
    eq(sandbox.modelAdvisories(model()).some((a) => a.name === 'Tick' && /Reads nothing consults: counter/.test(a.message)),
      true, 'and the read is advised as one nothing consults');
  });

  check('a projection\'s plan is the reads its fold makes: a call each, of the types planned', () => {
    let compared = 0;
    for (const { name, model } of modelsWithScenarios()) {
      for (const scenario of Object.values(model['projection-scenario-definitions'] || {})) {
        const plan = sandbox.projectionPlan(model, scenario.projection);
        const params = { ...(scenario.arguments || {}) };
        for (const [tag, value] of Object.entries(scenario.tags || {})) params[tag] = value && value.tagValue;
        const trace = [];
        const outcome = projectFromStore(model, storeOf(model, sandbox.scenarioLog(scenario)), scenario.projection, params, { trace });
        if (outcome.outcome !== 'projected') continue;
        const reads = trace.filter((entry) => entry.call === 'read');
        const sorted = (types) => [...types].sort();
        eq(reads.map((entry) => entry.query.map((item) => sorted(item.types))), plan.calls.map((call) => call.map((item) => sorted(item.types))),
          `${name}: ${scenario.projection}`);
        compared++;
      }
    }
    eq(compared > 10, true, `${compared} projection scenarios compared`);
  });

  const simple = () => {
    const model = build(PREDEFINED_INDEX('course-simple'));
    const log = [];
    drive(model, log, 'DefineCourse', { courseId: 'c1', capacity: 10 });
    drive(model, log, 'RegisterStudent', { studentId: 's1' });
    return { model, log };
  };

  check('reads that hang off the arguments are one read, no head, and the append comes after the last position read', () => {
    const { model, log } = simple();
    const store = storeOf(model, log);
    const trace = [];
    const outcome = handleCommand(model, store, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' }, { trace });
    eq([outcome.outcome, outcome.position], ['published', 3], 'published at 3');
    eq(outcome.events[0].tags, ['CourseId:c1', 'StudentId:s1'], 'tagged from the model');
    eq(calls(trace), ['read', 'append'], 'one read, one append');
    eq(trace[0].events.map((e) => e.position), [1, 2], 'what the read answered, with positions');
    eq(trace[1].condition, { failIfEventsMatch: trace[0].query, after: 2 }, 'the condition: what was read, after it');
    eq(trace[1].position, 3, 'and where it landed');
  });

  check('an append that lost the race is a conflict, and deciding again sees what won', () => {
    const { model } = simple();
    const store = memoryStore();
    const contested = racing(store, (n) => { if (n === 1) store.push(stored(model, 'CourseDefined', { courseId: 'c1', capacity: 5 })); });
    const trace = [];
    const first = handleCommand(model, contested, 'DefineCourse', { courseId: 'c1', capacity: 10 }, { trace });
    eq(first.outcome, 'conflict', 'conflict');
    eq(trace[trace.length - 1].integrity, true, 'the append said so');
    eq(store.events.length, 1, 'nothing of ours appended');
    const second = handleCommand(model, store, 'DefineCourse', { courseId: 'c1', capacity: 10 });
    eq([second.outcome, second.failedRule.rejection], ['rejected', 'Course already exists'], 'the second attempt is refused');
  });

  check('a command that publishes nothing appends nothing, and a failing store says at which call', () => {
    const { model, log } = simple();
    const store = storeOf(model, log);
    eq(handleCommand(model, store, 'DefineCourse', { courseId: 'c1', capacity: 10 }).outcome, 'rejected', 'rejected');
    eq(store.events.length, log.length, 'no append');
    for (const failing of ['read', 'append']) {
      const broken = { ...memoryStore(), [failing]: () => { throw new Error('unavailable'); } };
      const trace = [];
      const outcome = handleCommand(model, broken, 'DefineCourse', { courseId: 'c2', capacity: 1 }, { trace });
      eq([outcome.outcome, outcome.message], ['store', `${failing}: unavailable`], failing);
      eq(trace[trace.length - 1].failed, 'unavailable', `${failing} – traced`);
    }
    eq(handleCommand(model, memoryStore(), 'Nope', {}).outcome, 'error', 'no such command');
  });

  const scheduled = () => {
    const model = openSchedules().model();
    const log = [];
    drive(model, log, 'DefineCourse', { courseId: 'c1', capacity: 9, slots: ['2026-03-01T09'] });
    drive(model, log, 'DefineCourse', { courseId: 'c2', capacity: 9, slots: ['2026-03-01T11'] });
    drive(model, log, 'RegisterStudent', { studentId: 's1' });
    drive(model, log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' });
    drive(model, log, 'SubscribeStudentToCourse', { courseId: 'c2', studentId: 's1' });
    return { model, log };
  };

  check('a chained boundary takes head first, reads once per link, and appends after head', () => {
    const { model, log } = scheduled();
    const trace = [];
    const outcome = handleCommand(model, storeOf(model, log), 'RescheduleCourse', { courseId: 'c1', slots: ['2026-03-01T13'] }, { trace });
    eq(outcome.outcome, 'published', 'published');
    eq(calls(trace), ['head', 'read', 'read', 'read', 'append'], 'head, three reads, the append');
    eq(trace[4].condition.after, log.length, 'after head');
    eq(trace[4].condition.failIfEventsMatch.length, 3, 'covering every read');
  });

  check('an event matching the first read is not lost below a later read\'s answer', () => {
    const { model, log } = scheduled();
    const store = storeOf(model, log);
    // While c1 is read, s2 subscribes to c1 – which the first read
    // covers – and then c2 is rescheduled, which the third read returns.
    // An `after` taken from the reads would sit above the subscription.
    const contested = racing(store, (n) => {
      if (n !== 1) return;
      store.push(stored(model, 'StudentSubscribedToCourse', { courseId: 'c1', studentId: 's2' }));
      store.push(stored(model, 'CourseRescheduled', { courseId: 'c2', slots: ['2026-03-01T11'] }));
    });
    eq(handleCommand(model, contested, 'RescheduleCourse', { courseId: 'c1', slots: ['2026-03-01T13'] }).outcome,
      'conflict', 'refused, not appended over the subscription');
    eq(handleCommand(model, store, 'RescheduleCourse', { courseId: 'c1', slots: ['2026-03-01T13'] }).outcome,
      'published', 'and decided again');
  });

  // course-tenant, and a command whose inline read is tagged by an
  // alias's value: a query the chain of aliases alone does not count.
  const nextCourse = () => {
    const { id, model } = open_(PREDEFINED_INDEX('course-tenant'));
    addDefinition('command-definition', id, 'DefineNextCourse', {
      properties: [
        { name: 'tenantId', propertyType: 'TenantId', isOptional: false, isList: false },
        { name: 'capacity', propertyType: 'integer', isOptional: false, isList: false },
      ],
      boundary: [
        { alias: 'next', projection: 'CourseNumbering' },
        { alias: 'number', projection: 'TenantCourseNumbering', tags: { tenantId: { parameterName: 'tenantId' } } },
      ],
      conditions: [{
        leftHandSide: { projection: 'CourseStatus', tags: { courseId: { alias: 'next' } } },
        predicate: 'equals', rightHandSide: { enumMember: 'NonExistent' }, rejection: 'That course exists',
      }],
      publishes: [{ name: 'CourseDefined', parameters: {
        courseId: { alias: 'next' }, capacity: { parameterName: 'capacity' },
        tenantId: { parameterName: 'tenantId' }, courseNumber: { alias: 'number' },
      } }],
    });
    const m = model();
    eq(sandbox.deriveRounds(m['command-definitions'].DefineNextCourse).length, 1, 'one level of aliases');
    // With c1 defined, the dry run's first guess – the numbering's
    // initial "c1" – is wrong, so CourseStatus is asked a second time.
    const store = memoryStore([
      stored(m, 'TenantRegistered', { tenantId: 't1' }),
      stored(m, 'CourseDefined', { tenantId: 't1', courseId: 'c1', capacity: 5, courseNumber: '1' }),
    ]);
    return { model: m, store };
  };

  check('an inline read tagged by an alias is a second query, so head comes first', () => {
    const { model, store } = nextCourse();
    const trace = [];
    const outcome = handleCommand(model, store, 'DefineNextCourse', { tenantId: 't1', capacity: 5 }, { trace });
    eq(outcome.outcome, 'published', 'published');
    eq(outcome.events[0].data.courseId, 'c2', 'the next course');
    eq(calls(trace), ['head', 'read', 'read', 'append'], 'no restart');
    eq(trace[3].condition.after, 2, 'after head');
  });

  check('a second read nobody planned for restarts the decision with head', () => {
    const { model, store } = nextCourse();
    // Should the planned count ever fall short, the cycle must still not
    // take `after` from the reads.
    const planned = sandbox.boundarySummary;
    sandbox.boundarySummary = (...args) => ({ ...planned(...args), queries: [[]] });
    const trace = [];
    let outcome;
    try {
      outcome = handleCommand(model, store, 'DefineNextCourse', { tenantId: 't1', capacity: 5 }, { trace });
    } finally {
      sandbox.boundarySummary = planned;
    }
    eq(outcome.outcome, 'published', 'published');
    eq(calls(trace), ['read', 'restart:head', 'head', 'read', 'read', 'append'], 'restarted with head');
    eq(trace[5].condition.after, 2, 'after head, not after the reads');
  });

  check('a projection is one read, no head, at the last position it folds', () => {
    const { model, log } = simple();
    drive(model, log, 'ChangeCourseCapacity', { courseId: 'c1', newCapacity: 12 });
    drive(model, log, 'DefineCourse', { courseId: 'c2', capacity: 5 });
    const trace = [];
    eq(projectFromStore(model, storeOf(model, log), 'CourseCapacity', { courseId: 'c1' }, { trace }),
      { outcome: 'projected', value: 12, position: 3 }, 'value and position');
    eq(calls(trace), ['read'], 'one read');
    eq(projectFromStore(model, memoryStore(), 'CourseCapacity', { courseId: 'c1' }),
      { outcome: 'projected', value: 0, position: undefined }, 'folding nothing is at no position');
    eq(projectFromStore(model, memoryStore(), 'Nope', {}).outcome, 'error', 'no such projection');
  });

  check('a derived projection asks for all it folds in one read, as of one position', () => {
    const { model } = modelsWithScenarios().find((m) => m.name === 'content-decisions-derived.dcb.json');
    const store = memoryStore([
      stored(model, 'DocumentAdded', { id: 'd1' }),
      stored(model, 'TextUpdated', { docId: 'd1', text: 'a' }),
    ]);
    // Once the store answered, the document is published: a second read,
    // for the published text, would be newer than the current one.
    const contested = racing(store, (n) => { if (n === 1) store.push(stored(model, 'DocumentPublished', { docId: 'd1', text: 'a' })); });
    const trace = [];
    eq(projectFromStore(model, contested, 'DocumentHasPendingChanges', { documentId: 'd1' }, { trace }),
      { outcome: 'projected', value: true, position: 2 }, 'as of the one read');
    eq(calls(trace), ['read'], 'one read, no head');
  });

  check('an operand found only once another was folded has all of it read again', () => {
    // The first operand throws on an empty log, so the dry run never
    // reaches the second one. Its read must not be of a later moment.
    const answers = [];
    const read = (items) => { answers.push(items.map((item) => item.tags[0])); return []; };
    let ready = false;
    const outcome = sandbox.evThroughRounds({}, read, 'It', (port) => {
      port([{ types: ['A'], tags: ['X:1'] }]);
      if (!ready) { ready = true; throw new Error('not yet'); }
      port([{ types: ['B'], tags: ['Y:1'] }]);
      return 'done';
    }, { whole: true });
    eq(outcome.result, 'done', 'folded');
    eq(answers.map((tags) => [...tags].sort()), [['X:1'], ['X:1', 'Y:1']], 'the last call covers both');
  });

  check('a fold in steps is the fold, after every event and resumed from JSON', () => {
    let compared = 0;
    let derived = 0;
    for (const { name, model } of modelsWithScenarios()) {
      for (const scenario of Object.values(model['projection-scenario-definitions'] || {})) {
        const params = { ...(scenario.arguments || {}) };
        for (const [tag, value] of Object.entries(scenario.tags || {})) params[tag] = value && value.tagValue;
        const events = sandbox.scenarioLog(scenario).map((event) => stored(model, event.type, event.data));
        const fold = sandbox.resumableFold(model, scenario.projection, params);
        let state = fold.start;
        for (let seen = 0; seen <= events.length; seen++) {
          if (seen) state = JSON.parse(JSON.stringify(fold.step(state, events[seen - 1])));
          eq({ outcome: 'projected', value: fold.value(state) },
            (({ outcome, value }) => ({ outcome, value }))(
              projectFromStore(model, memoryStore(events.slice(0, seen)), scenario.projection, params)),
            `${name}: ${scenario.projection} after ${seen}`);
        }
        const trace = [];
        projectFromStore(model, memoryStore(events), scenario.projection, params, { trace });
        const spelled = (query) => query.map(({ types, tags }) => JSON.stringify([[...types].sort(), [...tags].sort()])).sort();
        eq(spelled(fold.query), spelled(trace.filter((entry) => entry.call === 'read').at(-1).query), `${name}: the same query`);
        compared++;
        if (sandbox.derivedOf(model['projection-definitions'][scenario.projection])) derived++;
      }
    }
    eq([compared > 5, derived > 0], [true, true], `${compared} scenarios compared, ${derived} derived`);
  });

  check('a fold in steps passes over what its query does not match, and starts afresh each time', () => {
    const { model } = simple();
    const fold = sandbox.resumableFold(model, 'CourseCapacity', { courseId: 'c1' });
    const step = (state, type, data) => fold.step(state, stored(model, type, data));
    const defined = step(fold.start, 'CourseDefined', { courseId: 'c1', capacity: 10 });
    eq(fold.value(step(defined, 'CourseDefined', { courseId: 'c2', capacity: 5 })), 10, 'another course');
    eq(fold.value(step(defined, 'StudentRegistered', { studentId: 's1' })), 10, 'another type');
    eq(fold.value(fold.start), 0, 'the start is untouched');
    for (const [projection, expected] of [['CourseCapacity', /without a value/], ['Nope', /no projection/]]) {
      let message = '';
      try { sandbox.resumableFold(model, projection, {}); } catch (error) { message = error.message; }
      eq(expected.test(message), true, `${projection}: ${message || 'not refused'}`);
    }
  });

  // A store whose positions are strings that neither compare nor count
  // the way they were given out: only the store knows their order.
  const opaque = (store) => {
    const name = (position) => (position === undefined ? undefined : `${(position * 7919) % 9973}#${position}`);
    const number = (position) => (position === undefined ? undefined : Number(position.split('#')[1]));
    return {
      head: () => name(store.head()),
      read: (query) => store.read(query).map(({ position, event }) => ({ position: name(position), event })),
      append(events, condition) {
        const answer = store.append(events, condition && { ...condition, after: number(condition.after) });
        return answer.integrity ? answer : { position: name(answer.position) };
      },
      name,
    };
  };

  check('positions are only handed back, so a store may spell them as it likes', () => {
    let compared = 0;
    for (const { name, model } of modelsWithScenarios()) {
      const both = (log, run) => {
        const plain = [];
        const spelled = [];
        const store = opaque(storeOf(model, log));
        const expected = run(storeOf(model, log), plain);
        const actual = run(store, spelled);
        eq(actual, 'position' in expected ? { ...expected, position: store.name(expected.position) } : expected, name);
        const afters = (trace) => trace.filter((entry) => entry.condition).map((entry) => entry.condition.after);
        eq(afters(spelled), afters(plain).map(store.name), `${name} – the same after`);
        eq(calls(spelled), calls(plain), `${name} – the same calls`);
        compared++;
      };
      for (const scenario of Object.values(model['scenario-definitions'] || {})) {
        both(sandbox.scenarioLog(scenario), (store, trace) => handleCommand(model, store, scenario.command,
          (scenario.when && scenario.when.arguments) || {}, { trace }));
      }
      for (const scenario of Object.values(model['projection-scenario-definitions'] || {})) {
        const params = { ...(scenario.arguments || {}) };
        for (const [tag, value] of Object.entries(scenario.tags || {})) params[tag] = value && value.tagValue;
        both(sandbox.scenarioLog(scenario), (store, trace) => projectFromStore(model, store, scenario.projection, params, { trace }));
      }
    }
    eq(compared > 60, true, `${compared} scenarios compared`);
  });
}

// ---------------------------------------------------------------
// Value schemas: what a command accepts and an event carries, as JSON
// Schema. Checked by validating every scenario's arguments, and every
// event the evaluator publishes for it, against them – with a validator
// for the keywords the generator writes and the shipped types use, as
// this suite takes no dependency.
// ---------------------------------------------------------------
{
  const errorsOf = (schema, value, defs, at = '$') => {
    if (schema.$ref) return errorsOf(defs[schema.$ref.split('/').pop()], value, defs, at);
    if (schema.anyOf) {
      return schema.anyOf.some((s) => !errorsOf(s, value, defs, at).length) ? [] : [`${at}: matches no alternative`];
    }
    const kind = value === null ? 'null' : Array.isArray(value) ? 'array'
      : Number.isInteger(value) ? 'integer' : typeof value;
    if (schema.type && schema.type !== kind && !(schema.type === 'number' && kind === 'integer')) {
      return [`${at}: ${kind}, not ${schema.type}`];
    }
    if (schema.enum && !schema.enum.some((m) => JSON.stringify(m) === JSON.stringify(value))) return [`${at}: not a member`];
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) return [`${at}: does not match ${schema.pattern}`];
    if (schema.minimum !== undefined && value < schema.minimum) return [`${at}: below ${schema.minimum}`];
    if (kind === 'array' && schema.items) return value.flatMap((v, i) => errorsOf(schema.items, v, defs, `${at}[${i}]`));
    if (kind === 'object' && schema.properties) {
      return [
        ...(schema.required || []).filter((k) => !(k in value)).map((k) => `${at}.${k}: missing`),
        ...Object.keys(value).filter((k) => !(k in schema.properties)).map((k) => `${at}.${k}: not declared`),
        ...Object.entries(value).filter(([k]) => k in schema.properties)
          .flatMap(([k, v]) => errorsOf(schema.properties[k], v, defs, `${at}.${k}`)),
      ];
    }
    return [];
  };
  const refOf = (typeName) => ({ $ref: `#/components/schemas/${typeName}` });

  check('every scenario\'s arguments and published events fit their schemas', () => {
    let checked = 0;
    for (const { name, model } of modelsWithScenarios()) {
      const defs = sandbox.customTypeSchemas(model, refOf);
      for (const scenario of Object.values(model['scenario-definitions'] || {})) {
        const args = (scenario.when && scenario.when.arguments) || {};
        eq(errorsOf(sandbox.commandArgumentsSchema(model, scenario.command, refOf), args, defs), [],
          `${name}: ${scenario.name} – arguments`);
        let result = null;
        try { result = evaluateCommand(model, sandbox.scenarioLog(scenario), scenario.command, args); } catch (e) { /* broken */ }
        for (const event of (result && result.events) || []) {
          eq(errorsOf(sandbox.eventPayloadSchema(model, event.type, refOf), event.data, defs), [],
            `${name}: ${scenario.name} – ${event.type}`);
        }
        checked++;
      }
    }
    eq(checked > 40, true, `${checked} scenarios checked`);
  });

  check('a command\'s schema is closed, and an optional argument may be left out or null', () => {
    const model = build(PREDEFINED_INDEX('course-simple'));
    const defs = sandbox.customTypeSchemas(model, refOf);
    const schema = sandbox.commandArgumentsSchema(model, 'DefineCourse', refOf);
    eq(schema.additionalProperties, false, 'closed');
    eq(errorsOf(schema, { courseId: 'c1', capacity: 2, capacityy: 3 }, defs), ['$.capacityy: not declared'], 'a misspelt key');
    eq(errorsOf(schema, { courseId: 'c1' }, defs), ['$.capacity: missing'], 'a required one missing');
    const optional = { name: 'note', propertyType: 'string', isOptional: true };
    const withOptional = sandbox.propertiesSchema(model, [optional]);
    eq([errorsOf(withOptional, {}, {}), errorsOf(withOptional, { note: null }, {})], [[], []], 'absent or null');
    eq(sandbox.propertiesSchema(model, [optional], undefined, { requireAll: true }).required, ['note'],
      'but an event always spells it out');
  });

  check('a custom type is its own schema, a composite its fields', () => {
    const model = build(SEQUENCE);
    const types = model['custom-type-definitions'];
    const scalar = Object.keys(types).find((t) => types[t].schema && types[t].schema.pattern);
    eq(sandbox.customTypeSchema(model, scalar), types[scalar].schema, `${scalar} carried over whole`);
    const cart = build(PREDEFINED_INDEX('pricing-simple'));
    const composite = Object.keys(cart['custom-type-definitions'])
      .find((t) => Array.isArray(cart['custom-type-definitions'][t].properties));
    const schema = sandbox.customTypeSchema(cart, composite);
    eq([schema.type, schema.additionalProperties, schema.required.length],
      ['object', false, cart['custom-type-definitions'][composite].properties.length], `${composite} as an object`);
    eq(sandbox.valueTypeSchema(cart, 'NoSuchType'), {}, 'an unresolved type allows anything');
  });
}

// ---------------------------------------------------------------
// Groups (11.0).
//
// A group owns projections that share its one tag; it is a name, not a
// boundary. Reading `course.capacity` reads that projection and
// nothing else, a projection moves in and out with every read of it
// rewritten, and a document from before 11.0 has its entities lifted
// into groups where that says the same thing.
// ---------------------------------------------------------------
{
  check('a grouped name is local inside the group and qualified outside', () => {
    eq(sandbox.groupLocalName('Course', 'CourseCapacity'), 'capacity', 'the group\'s name dropped where it leads');
    eq(sandbox.groupLocalName('Course', 'SubscriptionCount'), 'subscriptionCount', 'lowered either way');
    eq(sandbox.groupLocalName('Course', 'Coursework'), 'coursework', 'only a whole word is dropped');
    eq(sandbox.ungroupedProjectionName('Course', 'capacity'), 'CourseCapacity', 'and back');
    eq(sandbox.operandText({ projection: 'Course.capacity', tags: { courseId: { parameterName: 'courseId' } } }),
      'Course(courseId).capacity', 'a read in place, spelled through its group');
    eq(sandbox.operandText({ alias: 'course', property: 'seatsOn', arguments: { slot: { parameterName: 's' } } }),
      'course.seatsOn(s)', 'a member read with its own arguments');
  });

  check('an empty group is legal, and advised', () => {
    const { id, model } = openBlank('Empty');
    sandbox.createGroup(id, 'Course', { name: 'courseId', tagType: 'CourseId' }, { icon: '📚' });
    eq(model()['custom-type-definitions'].CourseId, { schema: { type: 'string' }, isTag: true },
      'a tag type named for the first time is created alongside it');
    eq(model()['group-definitions'].Course, { icon: '📚', tag: { name: 'courseId', tagType: 'CourseId' }, projections: [] },
      'stored');
    eq(sandbox.modelAdvisories(model()).map((a) => [a.kind, a.name, /no projections yet/.test(a.message)]),
      [['group-definition', 'Course', true]], 'one advisory: it is empty');
    eq(sandbox.experimentalFeatures(model()), [], 'and nothing experimental');
  });

  check('a group and a top-level projection share one namespace', () => {
    const { id, model } = open_(SIMPLE);
    const refused = (fn) => { try { fn(); return ''; } catch (error) { return error.message; } };
    eq(/already exists/.test(refused(() => sandbox.createGroup(id, 'CourseStatus', { name: 'courseId', tagType: 'CourseId' }))),
      true, 'a group named like a projection');
    sandbox.createGroup(id, 'Course', { name: 'courseId', tagType: 'CourseId' });
    eq(/already exists/.test(refused(() => addDefinition('projection-definition', id, 'Course',
      { tags: [], valueType: 'integer', isList: false, initialValue: 0, handlers: [] }))), true, 'a projection named like a group');
    eq(/already exists/.test(refused(() => renameDefinition('projection-definition', id, 'CourseStatus', 'Course'))),
      true, 'a projection renamed into a group\'s name');
    eq(/already exists/.test(refused(() => renameDefinition('group-definition', id, 'Course', 'CourseCapacity'))),
      true, 'a group renamed into a projection\'s name');
    const imported = deepClone(buildShareEnvelope(model(), []));
    imported.projectionDefinitions.push({ ...imported.projectionDefinitions[0], name: 'Course' });
    const { skipped } = importModelFromEnvelope(imported);
    eq(skipped.map((s) => [s.kind, s.name]), [['projection-definition', 'Course']], 'and on import the second is skipped');
    const collections = {};
    for (const kind of ['group-definition', 'event-definition', 'projection-definition', 'command-definition', 'custom-type-definition']) {
      collections[kind] = deepClone(model()[sandbox.DEF_COLLECTIONS[kind]]);
    }
    collections['projection-definition'].Course = collections['projection-definition'].CourseStatus;
    eq(/both named "Course"/.test(refused(() => sandbox.replaceDefinitions(id, { collections }))), true,
      'and a text naming both is refused whole');
  });

  check('moving a projection in drops its tag, names it locally and rewrites every read', () => {
    const { id, model } = open_(PREDEFINED_INDEX('content-decisions-derived'));
    sandbox.createGroup(id, 'Document', { name: 'docId', tagType: 'DocumentId' });
    // Tagged `documentId`, moved into a group whose tag is `docId`: the
    // tag goes, and every read keyed by the old name is keyed by the new.
    eq(sandbox.groupsAccepting(model(), 'DocumentCurrentText'), ['Document'], 'offered where the tag type matches');
    eq(sandbox.moveProjectionIntoGroup(id, 'DocumentCurrentText', 'Document'), 'Document.currentText', 'named locally');
    const inner = model()['group-definitions'].Document.projections[0];
    eq([inner.name, inner.tags], ['currentText', undefined], 'no tag of its own');
    eq('DocumentCurrentText' in model()['projection-definitions'], false, 'gone from the top level');
    // A read in place is said through an alias of the group, named off
    // the value it is read by – not `Document(docId).currentText` in
    // front of every rule.
    eq(lists(model()['command-definitions'].UpdateText).conditions[1].leftHandSide,
      { alias: 'doc', property: 'currentText' }, 'a read in place, through an alias of the group');
    const docAlias = { alias: 'doc', group: 'Document', tags: { docId: { parameterName: 'docId' } } };
    eq(model()['command-definitions'].UpdateText.boundary.filter((b) => b.group), [docAlias], 'bound once');
    eq(model()['projection-definitions'].DocumentHasPendingChanges.derived.leftHandSide,
      { projection: 'Document.currentText', tags: { docId: { parameterName: 'documentId' } } }, 'a derived operand outside');
    eq(sandbox.modelAdvisories(model()), [], 'advisory-clean');

    // The derived one moved in too reads its sibling bare, and its own
    // tag reference follows the group's name.
    sandbox.moveProjectionIntoGroup(id, 'DocumentPublishedText', 'Document');
    sandbox.moveProjectionIntoGroup(id, 'DocumentHasPendingChanges', 'Document');
    const pending = model()['group-definitions'].Document.projections.find((p) => p.name === 'hasPendingChanges');
    eq(pending.derived.leftHandSide, { projection: 'currentText' }, 'a sibling, by local name');
    eq(pending.derived.rightHandSide, { projection: 'publishedText' }, 'both sides');
    eq(model()['command-definitions'].UpdateText.boundary.filter((b) => b.group), [docAlias],
      'the commands\' reads of the later ones gathered under the same alias');
    eq(sandbox.modelAdvisories(model()), [], 'still clean');
    const log = [{ type: 'DocumentAdded', data: { id: 'd1' } }, { type: 'TextUpdated', data: { docId: 'd1', text: 'a' } }];
    eq(foldMember(model(), log, 'Document', 'hasPendingChanges', 'd1'), true, 'and it derives as before');
    eq(evaluateCommand(model(), log, 'PublishDocument', { docId: 'd1' }).outcome, 'published', 'and commands decide as before');
  });

  check('a projection whose tag does not match is not moved in', () => {
    const { id } = open_(SIMPLE);
    sandbox.createGroup(id, 'Course', { name: 'courseId', tagType: 'CourseId' });
    let message = '';
    try { sandbox.moveProjectionIntoGroup(id, 'StudentExists', 'Course'); } catch (error) { message = error.message; }
    eq(/only a projection tagged by exactly that moves in/.test(message), true, message);
    sandbox.moveProjectionIntoGroup(id, 'CourseStatus', 'Course');
    message = '';
    try { sandbox.moveProjectionIntoGroup(id, 'CourseCapacity', 'Course', 'status'); } catch (error) { message = error.message; }
    eq(/already has a projection named "status"/.test(message), true, message);
  });

  check('moving every projection in and out again is the model it was', () => {
    const { id, model } = open_(SEQUENCE);
    const before = definitionsToSchema(model());
    sandbox.createGroup(id, 'Course', { name: 'courseId', tagType: 'CourseId' });
    for (const name of ['CourseStatus', 'CourseCapacity', 'CourseSubscriptionCount', 'CourseSubscribedStudentIds']) {
      sandbox.moveProjectionIntoGroup(id, name, 'Course');
    }
    eq(sandbox.modelAdvisories(model()), [], 'clean in a group');
    for (const local of ['status', 'capacity', 'subscriptionCount', 'subscribedStudentIds']) {
      sandbox.moveProjectionOutOfGroup(id, `Course.${local}`);
    }
    removeDefinition('group-definition', id, 'Course');
    const after = definitionsToSchema(model());
    eq(after.commandDefinitions, before.commandDefinitions, 'every read where it was');
    eq(after.projectionDefinitions.map((p) => p.name).sort(), before.projectionDefinitions.map((p) => p.name).sort(),
      'every projection back under its name');
    eq(after.projectionDefinitions.find((p) => p.name === 'CourseCapacity').tags, [{ name: 'courseId', tagType: 'CourseId' }],
      'its tag restored');
  });

  check('moving a projection out turns a member read into the read it stood for', () => {
    const { id, model } = open_(GROUPED);
    eq(sandbox.moveProjectionOutOfGroup(id, 'Student.subscriptionCount'), 'StudentSubscriptionCount', 'named from its group');
    const subscribe = lists(model()['command-definitions'].SubscribeStudentToCourse);
    eq(subscribe.conditions.find((c) => c.rejection === 'Student is subscribed to too many courses').leftHandSide,
      { projection: 'StudentSubscriptionCount', tags: { studentId: { parameterName: 'studentId' } } }, 'read in place');
    eq(subscribe.boundary.some((b) => b.alias === 'student'), true, 'the group binding stays while a rule still reads it');
    sandbox.moveProjectionOutOfGroup(id, 'Student.exists');
    eq(model()['command-definitions'].SubscribeStudentToCourse.boundary.some((b) => b.alias === 'student'), false,
      'and goes with the last member it was read for');
    eq(sandbox.modelAdvisories(model()).filter((a) => a.kind !== 'group-definition'), [], 'clean');
    const log = [];
    drive(model(), log, 'DefineCourse', { courseId: 'c1', capacity: 1 });
    drive(model(), log, 'RegisterStudent', { studentId: 's1' });
    drive(model(), log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' });
    eq(foldProjection(model(), log, 'StudentSubscriptionCount', { tags: { studentId: 's1' } }), 1, 'and folds');
  });

  check('renaming a group moves its bindings and every qualified read', () => {
    const { id, model } = open_(GROUPED);
    const body = lists(model()['command-definitions'].ArchiveCourse);
    body.conditions.push({ leftHandSide: { projection: 'Course.capacity', tags: { courseId: { parameterName: 'courseId' } } },
      predicate: 'greaterThan', rightHandSide: 0, rejection: 'No seats' });
    updateDefinition('command-definition', id, 'ArchiveCourse', body);
    renameDefinition('group-definition', id, 'Course', 'Lecture');
    const archive = lists(model()['command-definitions'].ArchiveCourse);
    eq(archive.boundary[0].group, 'Lecture', 'the binding');
    eq(archive.conditions[1].leftHandSide.projection, 'Lecture.capacity', 'the read in place');
    eq(sandbox.modelAdvisories(model()), [], 'nothing dangles');
  });

  check('a member takes its own arguments, and each is its own read', () => {
    const { id, model } = open_(GROUPED);
    addDefinition('projection-definition', id, 'Course.hasRoomFor', {
      arguments: [{ name: 'seats', propertyType: 'integer' }],
      valueType: 'boolean', isList: false,
      derived: { leftHandSide: { projection: 'free' }, predicate: 'greaterThanOrEquals', rightHandSide: { parameterName: 'seats' } },
    });
    addDefinition('projection-definition', id, 'Course.free', {
      valueType: 'integer', isList: false,
      derived: { leftHandSide: { projection: 'capacity' }, operator: 'subtract', rightHandSide: { projection: 'subscriptionCount' } },
    });
    const body = lists(model()['command-definitions'].SubscribeStudentToCourse);
    body.conditions = body.conditions.filter((c) => c.rejection !== 'Course is full');
    body.conditions.push({ leftHandSide: { alias: 'course', property: 'hasRoomFor', arguments: { seats: 1 } },
      predicate: 'isTrue', rejection: 'Course is full' });
    updateDefinition('command-definition', id, 'SubscribeStudentToCourse', body);
    eq(sandbox.modelAdvisories(model()), [], 'clean');
    const log = [];
    drive(model(), log, 'DefineCourse', { courseId: 'c1', capacity: 1 });
    drive(model(), log, 'RegisterStudent', { studentId: 's1' });
    drive(model(), log, 'RegisterStudent', { studentId: 's2' });
    drive(model(), log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' });
    const refused = evaluateCommand(model(), log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's2' });
    eq([refused.outcome, refused.failedRule.text], ['rejected', 'course.hasRoomFor(1) isTrue'], 'refused by it');
    eq(refused.reads.course.instances[0].properties['hasRoomFor(1)'], false, 'reported under its arguments');
    const types = sandbox.deriveDcb(model(), model()['command-definitions'].SubscribeStudentToCourse).items
      .find((item) => item.alias === 'course').types;
    eq(types.includes('CourseCapacityChanged'), true, 'its siblings\' events are in the query');

    const missing = deepClone(body);
    delete missing.conditions[missing.conditions.length - 1].leftHandSide.arguments;
    updateDefinition('command-definition', id, 'SubscribeStudentToCourse', missing);
    eq(sandbox.modelAdvisories(model()).some((a) => /without "seats", which it takes as an argument/.test(a.message)), true,
      'a member read without its argument is advised');
  });

  check('moving in folds a command\'s reads into aliases of the group, as one would write them', () => {
    const { id, model } = open_(PREDEFINED_INDEX('course-simple'));
    const byCourse = () => ({ courseId: { parameterName: 'courseId' } });
    addDefinition('command-definition', id, 'Probe', {
      properties: [
        { name: 'courseId', propertyType: 'CourseId', isOptional: false, isList: false },
        { name: 'course', propertyType: 'string', isOptional: false, isList: false },
        { name: 'courseIds', propertyType: 'CourseId', isOptional: false, isList: true },
      ],
      boundary: [
        { alias: 'cap', projection: 'CourseCapacity', tags: byCourse() },
        { alias: 'status', projection: 'CourseStatus', tags: byCourse() },
      ],
      conditions: [
        { leftHandSide: { alias: 'cap' }, predicate: 'lessThan', rightHandSide: 100, rejection: 'a' },
        { leftHandSide: { alias: 'status' }, predicate: 'equals', rightHandSide: { enumMember: 'Existent' }, rejection: 'b' },
        { leftHandSide: { projection: 'CourseSubscriptionCount', tags: byCourse() }, predicate: 'lessThan',
          rightHandSide: 10, rejection: 'c' },
        { leftHandSide: { projection: 'CourseSubscriptionCount', tags: { courseId: { each: { parameterName: 'courseIds' } } } },
          predicate: 'lessThan', rightHandSide: 10, rejection: 'd' },
      ],
      publishes: [],
    });
    sandbox.createGroup(id, 'Course', { name: 'courseId', tagType: 'CourseId' });
    for (const name of ['CourseCapacity', 'CourseStatus', 'CourseSubscriptionCount']) sandbox.moveProjectionIntoGroup(id, name, 'Course');
    const probe = lists(model()['command-definitions'].Probe);
    // `course` is a payload property, so the alias is numbered past it.
    eq(probe.boundary, [
      { alias: 'course2', group: 'Course', tags: byCourse() },
      { alias: 'courses', group: 'Course', tags: { courseId: { each: { parameterName: 'courseIds' } } } },
    ], 'aliases of projections with the same tags fold into one of the group, a fan-out named off its list');
    eq(probe.conditions.map((c) => c.leftHandSide), [
      { alias: 'course2', property: 'capacity' },
      { alias: 'course2', property: 'status' },
      { alias: 'course2', property: 'subscriptionCount' },
      { alias: 'courses', property: 'subscriptionCount' },
    ], 'every use a member read; a read in place reuses the alias with the same tags');
    eq(sandbox.aliasBaseFor('Course', { courseId: { parameterName: 'otherCourseId' } }), 'otherCourse', 'named off the value');
    eq(sandbox.aliasBaseFor('Course', { courseId: { tagType: 'CourseId', tagValue: 'c1' } }), 'course', 'or the group');
    eq(sandbox.aliasBaseFor('Course', { courseId: { each: { alias: 'student', property: 'subscribedCourseIds' } } }),
      'subscribedCourses', 'a fan-out off its list');
  });

  check('a 10.x entity becomes a group where every projection it binds is its own', () => {
    resetStore();
    const envelope = legacyEnvelope();
    // A read in place of a bound projection, and a scenario about one:
    // both are rewritten to go through the group.
    envelope.commandDefinitions.find((c) => c.name === 'ArchiveCourse').conditions.push({
      leftHandSide: { projection: 'CourseCapacity', tags: { courseId: { parameterName: 'courseId' } } },
      predicate: 'greaterThan', rightHandSide: 0, rejection: 'No seats' });
    envelope.projectionScenarioDefinitions = [{ id: 'cap', projection: 'CourseCapacity',
      tags: { courseId: { tagType: 'CourseId', tagValue: 'c1' } }, given: [], then: 0 }];
    resetStore();
    const { modelId, skipped, converted } = importModelFromEnvelope(envelope);
    const model = sandbox.projectState()[modelId];
    eq(skipped, [], 'nothing skipped');
    eq(converted.map((c) => c.note), ['Entity Student became the group Student.', 'Entity Course became the group Course.'],
      'what became of each entity');
    eq(Object.keys(model['projection-definitions']), [], 'every projection moved into its group');
    eq(model['group-definitions'].Course.projections.map((p) => p.name),
      ['status', 'capacity', 'subscriptionCount', 'subscribedStudentIds'], 'under the names it bound them by');
    eq([model['group-definitions'].Course.icon, model['group-definitions'].Course.tag], ['📚', { name: 'courseId', tagType: 'CourseId' }],
      'its icon kept, its tag its identifier\'s');
    eq(model['command-definitions'].ArchiveCourse.boundary, [{ alias: 'course', group: 'Course', tags: { courseId: { parameterName: 'courseId' } } }],
      'an entity binding is a group binding');
    eq(lists(model['command-definitions'].ArchiveCourse).conditions[1].leftHandSide, { alias: 'course', property: 'capacity' },
      'a read in place, through the alias the entity was read by');
    eq(model['projection-scenario-definitions'].cap.projection, 'Course.capacity', 'a scenario');
    eq(sandbox.modelAdvisories(model), [], 'advisory-clean');
    eq(sandbox.experimentalFeatures(model), [], 'and nothing experimental is left');
  });

  check('a 10.x entity that would not say the same as a group is restated as plain reads', () => {
    // Course binds `CourseCapacity`, and so does Lecture: one projection
    // cannot be owned by two groups.
    const entities = { ...LEGACY_ENTITIES,
      Lecture: { icon: '🎓', identifierType: 'CourseId', properties: [['seats', 'CourseCapacity']] } };
    const envelope = legacyEnvelope(SIMPLE, entities);
    const subscribe = envelope.commandDefinitions.find((c) => c.name === 'SubscribeStudentToCourse');
    subscribe.boundary.push({ alias: 'lecture', entity: 'Lecture', id: { parameterName: 'courseId' } });
    subscribe.conditions.push({ leftHandSide: { alias: 'lecture', property: 'seats' }, predicate: 'greaterThan',
      rightHandSide: 0, rejection: 'No seats' });
    resetStore();
    const { modelId, converted } = importModelFromEnvelope(envelope);
    const model = sandbox.projectState()[modelId];
    eq(converted.map((c) => c.note), [
      'Entity Student became the group Student.',
      'Entity Course was restated as plain reads – CourseCapacity is bound more than once.',
      'Entity Lecture was restated as plain reads – CourseCapacity is bound more than once.',
    ], 'said, with the reason');
    eq(Object.keys(model['group-definitions']), ['Student'], 'only the clean one is a group');
    const body = lists(model['command-definitions'].SubscribeStudentToCourse);
    eq(body.boundary.map((b) => b.alias), ['student'], 'the restated bindings are gone');
    eq(body.conditions[0].leftHandSide, { projection: 'CourseStatus', tags: { courseId: { parameterName: 'courseId' } } },
      'a property read is the read in place it stood for');
    eq(body.conditions[1].leftHandSide, { alias: 'student', property: 'exists' }, 'a clean group\'s read stays a member read');
    eq(sandbox.modelAdvisories(model), [], 'advisory-clean');
    const log = [];
    drive(model, log, 'DefineCourse', { courseId: 'c1', capacity: 1 });
    drive(model, log, 'RegisterStudent', { studentId: 's1' });
    eq(evaluateCommand(model, log, 'SubscribeStudentToCourse', { courseId: 'c1', studentId: 's1' }).outcome, 'published',
      'and it decides as it did');
  });

  check('a 10.x excluding keeps its command out of the import, and says so', () => {
    const envelope = legacyEnvelope();
    const course = envelope.commandDefinitions.find((c) => c.name === 'SubscribeStudentToCourse');
    course.boundary.push({ alias: 'others', entity: 'Course', id: { each: { parameterName: 'courseIds' } },
      excluding: { parameterName: 'courseId' } });
    course.properties.push({ name: 'courseIds', propertyType: 'CourseId', isOptional: false, isList: true });
    course.conditions.push({ leftHandSide: { alias: 'others', property: 'status' }, predicate: 'equals',
      rightHandSide: { enumMember: 'Existent' }, rejection: 'Another course is not active' });
    resetStore();
    const { modelId, converted } = importModelFromEnvelope(envelope);
    const model = sandbox.projectState()[modelId];
    eq(converted.some((c) => c.name === 'SubscribeStudentToCourse'
      && /"others" excluded courseId/.test(c.note) && /not imported/.test(c.note)), true,
      'the note says what was refused, and why');
    eq(model['command-definitions'].SubscribeStudentToCourse, undefined,
      'reading every instance would change its rules, so the command stays out');
    eq(!!model['command-definitions'].DefineCourse, true, 'the rest of the model loads');
  });

  check('a 10.x derived projection bound by an entity reads its siblings bare once lifted', () => {
    const entities = { Document: { icon: '📄', lifecycle: 'status', properties: [
      ['status', 'DocumentLifecycle'], ['currentText', 'DocumentCurrentText'], ['publishedText', 'DocumentPublishedText'],
      ['hasPendingChanges', 'DocumentHasPendingChanges']] } };
    const envelope = legacyEnvelope(PREDEFINED_INDEX('content-decisions-derived'), entities);
    resetStore();
    const { modelId } = importModelFromEnvelope(envelope);
    const model = sandbox.projectState()[modelId];
    const pending = model['group-definitions'].Document.projections.find((p) => p.name === 'hasPendingChanges');
    eq([pending.derived.leftHandSide, pending.derived.rightHandSide],
      [{ projection: 'currentText' }, { projection: 'publishedText' }], 'siblings, by local name');
    eq(sandbox.modelAdvisories(model), [], 'advisory-clean');
    const log = [{ type: 'DocumentAdded', data: { id: 'd1' } }];
    eq(evaluateCommand(model, log, 'PublishDocument', { docId: 'd1' }).outcome, 'published', 'it decides');
    eq(foldMember(model, log, 'Document', 'hasPendingChanges', 'd1'), true, 'and derives');
  });
}

// 11.0 removed scripted projections, currentValue, guarded emissions and
// optional reads. A document saying one of the first two is refused
// whole – nothing else in it can be trusted to decide what it decided –
// and a command saying one of the last two is left out, and said, as
// an `excluding` is: dropping it would change what the command decides.
{
  const refusal = (envelope) => {
    resetStore();
    try { importModelFromEnvelope(envelope); } catch (error) { return error instanceof sandbox.DomainError ? error.message : `threw ${error}`; }
    return null;
  };
  const current = () => deepClone(buildShareEnvelope(build(SIMPLE), []));
  const grouped = () => deepClone(buildShareEnvelope(build(GROUPED), []));

  check('a scripted projection refuses the whole document, top-level or grouped, 10.x or 11.0', () => {
    const top = current();
    const count = top.projectionDefinitions.find((p) => p.name === 'CourseSubscriptionCount');
    count.script = { initialState: 0 };
    count.handlers = count.handlers.map((h) => ({ event: h.event, code: 'state + 1' }));
    eq(refusal(top), 'Projection "CourseSubscriptionCount" is scripted – 11.0 has no scripted projections, '
      + 'so this model cannot be imported.', 'named, with the definition');
    eq(Object.keys(sandbox.projectState()).length, 0, 'nothing loaded');

    const inGroup = grouped();
    const capacity = inGroup.groupDefinitions.find((g) => g.name === 'Course').projections.find((p) => p.name === 'capacity');
    capacity.script = { initialState: 0 };
    eq(/^Projection "Course\.capacity" is scripted/.test(refusal(inGroup)), true, 'a grouped one, named qualified');

    const legacy = legacyEnvelope();
    legacy.projectionDefinitions.find((p) => p.name === 'StudentExists').script = { initialState: false };
    eq(/^Projection "StudentExists" is scripted/.test(refusal(legacy)), true, 'and in a 10.x document');

    const codeOnly = current();
    codeOnly.projectionDefinitions.find((p) => p.name === 'CourseCapacity').handlers[0].code = 'state';
    eq(/^Projection "CourseCapacity" is scripted/.test(refusal(codeOnly)), true, 'code on a handler is a script too');
  });

  check('the write path refuses a script', () => {
    const { id, model } = open_(SIMPLE);
    const capacity = deepClone(model()['projection-definitions'].CourseCapacity);
    let refused = null;
    try {
      updateDefinition('projection-definition', id, 'CourseCapacity', { ...capacity, script: { initialState: 0 } });
    } catch (error) { refused = error.message; }
    eq(refused, 'Projection "CourseCapacity" is scripted – 11.0 has no scripted projections.', 'named');
  });

  check('currentValue refuses the whole document', () => {
    const envelope = current();
    const capacity = envelope.projectionDefinitions.find((p) => p.name === 'CourseCapacity');
    capacity.handlers.push({ event: 'StudentSubscribedToCourse', operation: 'set', value: { currentValue: true } });
    eq(refusal(envelope), 'Projection "CourseCapacity" sets a value from currentValue – 11.0 has no currentValue, '
      + 'so this model cannot be imported.', 'named, with the definition');
    eq(Object.keys(sandbox.projectState()).length, 0, 'nothing loaded');
  });

  check('a guarded emission keeps its command out of the import, and says so', () => {
    const envelope = current();
    const subscribe = envelope.commandDefinitions.find((c) => c.name === 'SubscribeStudentToCourse');
    subscribe.steps.find((step) => step.name)['when'] = [{ leftHandSide: { parameterName: 'courseId' }, predicate: 'equals', rightHandSide: 'c1' }];
    resetStore();
    const { modelId, converted } = importModelFromEnvelope(envelope);
    const model = sandbox.projectState()[modelId];
    eq(converted.filter((c) => c.name === 'SubscribeStudentToCourse').map((c) => c.note),
      ['SubscribeStudentToCourse\'s emission of "StudentSubscribedToCourse" was guarded (when …), which nothing can say '
        + 'any more – the command was not imported, since publishing it every time would change what it decides.'],
      'the note says what was refused, and why');
    eq(model['command-definitions'].SubscribeStudentToCourse, undefined, 'the command stays out');
    eq(!!model['command-definitions'].DefineCourse, true, 'the rest of the model loads');
  });

  check('the write path refuses a guarded emission', () => {
    const { id, model } = open_(SIMPLE);
    const subscribe = lists(model()['command-definitions'].SubscribeStudentToCourse);
    subscribe.publishes[0].when = [{ leftHandSide: { parameterName: 'courseId' }, predicate: 'equals', rightHandSide: 'c1' }];
    let refused = null;
    try { updateDefinition('command-definition', id, 'SubscribeStudentToCourse', subscribe); } catch (error) { refused = error.message; }
    eq(refused, 'Command "SubscribeStudentToCourse" guards its emission of "StudentSubscribedToCourse" (when …) – '
      + '11.0 has no guarded emissions.', 'named');
  });

  // The log 10.x kept, holding `envelopes` as models: an entity is a
  // kind of its own there, and nothing else about an event differs.
  const PREVIOUS_LOG = 'dcb-playground:events:v23';
  const previousLog = (...envelopes) => JSON.stringify(envelopes.flatMap((envelope, i) => {
    const event = (type, data) => ({ type, data: { 'dcb-model-id': `old${i + 1}`, ...data } });
    const added = (kind, list, key = 'name') => (list || []).map(({ [key]: name, ...body }) => event(`${kind}-added`, { name, body }));
    return [
      event('dcb-model-created', { name: envelope.name }),
      ...added('custom-type-definition', envelope.customTypeDefinitions),
      ...added('event-definition', envelope.eventDefinitions),
      ...added('entity-definition', envelope.entityDefinitions),
      ...added('projection-definition', envelope.projectionDefinitions),
      ...added('command-definition', envelope.commandDefinitions),
      ...added('scenario-definition', envelope.scenarioDefinitions, 'id'),
    ];
  }));
  const stateOf = (id) => sandbox.projectState()[id];

  check('a model saved by the previous version is listed, and updated under its id', () => {
    const saved = previousLog(legacyEnvelope());
    resetStore();
    eq(sandbox.previousModels(), [], 'none without its log');
    store.set(PREVIOUS_LOG, saved);
    const [entry, ...others] = sandbox.previousModels();
    eq([entry.id, entry.updated, others.length], ['old1', false, 0], 'listed, not updated');
    eq([entry.envelope.dcbModelVersion, entry.envelope.entityDefinitions.length, 'groupDefinitions' in entry.envelope], ['10.1', 2, false],
      'as the 10.x document it is');
    eq(sandbox.previousModelUpdate('old1').lost, [], 'nothing is lost');
    eq(Object.keys(sandbox.projectState()), [], 'and asking stores nothing');

    sandbox.updatePreviousModel('old1');
    eq(Object.keys(stateOf('old1')['group-definitions']), ['Student', 'Course'], 'its entities are groups');
    eq(sandbox.modelAdvisories(stateOf('old1')), [], 'advisory-clean');
    eq([store.get(PREVIOUS_LOG) === saved, sandbox.previousModels()[0].updated], [true, true], 'the original is untouched');
    sandbox.renameDcbModel('old1', 'Edited');
    sandbox.updatePreviousModel('old1');
    eq(stateOf('old1').name, 'Edited', 'updating again takes nothing back');
    sandbox.deleteDcbModel('old1');
    eq(sandbox.previousModels()[0].updated, false, 'deleted, the original can be updated anew');
  });

  check('what 11.0 cannot say is left out of an update, and said beforehand', () => {
    const envelope = legacyEnvelope();
    envelope.projectionDefinitions.find((p) => p.name === 'CourseCapacity').script = { initialState: 0 };
    envelope.commandDefinitions.find((c) => c.name === 'SubscribeStudentToCourse').boundary
      .find((b) => b.entity === 'Course').isOptional = true;
    envelope.scenarioDefinitions = ['SubscribeStudentToCourse', 'DefineCourse']
      .map((command, i) => ({ id: `s${i}`, command, given: [], when: { arguments: {} }, then: { events: [] } }));
    resetStore();
    store.set(PREVIOUS_LOG, previousLog(envelope));
    const { lost } = sandbox.previousModelUpdate('old1');
    eq(lost.length, 2, 'both');
    eq(/optional read.*Its scenario goes with it\.$/.test(lost[0]), true, lost[0]);
    eq(/^Projection "Course\.capacity" is scripted – .* It is left out/.test(lost[1]), true, lost[1]);
    sandbox.updatePreviousModel('old1');
    const model = stateOf('old1');
    eq(model['group-definitions'].Course.projections.map((p) => p.name), ['status', 'subscriptionCount', 'subscribedStudentIds'],
      'the group without the scripted one');
    eq([Object.keys(model['scenario-definitions']), !!model['command-definitions'].SubscribeStudentToCourse], [['s1'], false],
      'the command and its scenario gone, the others there');
    let refused = '';
    try { importModelFromEnvelope(sandbox.previousModels()[0].envelope); } catch (error) { refused = error.message; }
    eq(/cannot be imported/.test(refused), true, 'a document from elsewhere is still refused whole');
  });

  check('an original is removed on its own, and an unreadable log is left alone', () => {
    const envelope = legacyEnvelope();
    resetStore();
    store.set(PREVIOUS_LOG, previousLog(envelope, { ...envelope, name: 'Another' }));
    eq(sandbox.previousModels().map((m) => m.name)[0], 'Another', 'by name');
    sandbox.removePreviousModel('old1');
    eq(sandbox.previousModels().map((m) => m.id), ['old2'], 'the other stays');
    sandbox.removePreviousModel('old2');
    eq(store.has(PREVIOUS_LOG), false, 'and the log goes with the last');
    store.set(PREVIOUS_LOG, '{broken');
    eq([sandbox.previousModels(), store.get(PREVIOUS_LOG)], [[], '{broken'], 'unreadable');
  });

  check('an update that does not fit stores nothing', () => {
    const saved = previousLog(legacyEnvelope());
    resetStore();
    store.set(PREVIOUS_LOG, saved);
    const setItem = sandbox.localStorage.setItem;
    sandbox.localStorage.setItem = () => { throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); };
    let refused = '';
    try { sandbox.updatePreviousModel('old1'); } catch (error) { refused = error.message; } finally { sandbox.localStorage.setItem = setItem; }
    eq([/storage for this site is full/.test(refused), Object.keys(sandbox.projectState())], [true, []], refused);
  });

  check('an optional read keeps its command out of the import, and says so – a 10.x entity\'s too', () => {
    const envelope = grouped();
    const subscribe = envelope.commandDefinitions.find((c) => c.name === 'SubscribeStudentToCourse');
    subscribe.boundary.find((b) => b.group === 'Course').isOptional = true;
    const alias = subscribe.boundary.find((b) => b.group === 'Course').alias;
    resetStore();
    const { modelId, converted } = importModelFromEnvelope(envelope);
    const model = sandbox.projectState()[modelId];
    eq(converted.filter((c) => c.name === 'SubscribeStudentToCourse').map((c) => c.note),
      [`SubscribeStudentToCourse's "${alias}" was an optional read (${alias}?), which nothing can say any more – the `
        + 'command was not imported, since an unset identifier would now be an error where it used to read nothing.'],
      'the note says what was refused, and why');
    eq(model['command-definitions'].SubscribeStudentToCourse, undefined, 'the command stays out');
    eq(!!model['group-definitions'].Course && !!model['command-definitions'].DefineCourse, true, 'the rest loads');

    const legacy = legacyEnvelope();
    legacy.commandDefinitions.find((c) => c.name === 'SubscribeStudentToCourse').boundary
      .find((b) => b.entity === 'Course').isOptional = true;
    resetStore();
    const lifted = importModelFromEnvelope(legacy);
    eq(sandbox.projectState()[lifted.modelId]['command-definitions'].SubscribeStudentToCourse, undefined, 'a 10.x one too');
    eq(lifted.converted.some((c) => c.name === 'SubscribeStudentToCourse' && /optional read/.test(c.note)), true, 'and said');
  });

  check('the write path refuses an optional read', () => {
    const { id, model } = open_(GROUPED);
    const read = lists(model()['command-definitions'].SubscribeStudentToCourse);
    read.boundary.find((b) => b.alias === 'course').isOptional = true;
    let refused = null;
    try { updateDefinition('command-definition', id, 'SubscribeStudentToCourse', read); } catch (error) { refused = error.message; }
    eq(refused, 'Command "SubscribeStudentToCourse" reads "course" optionally (course?) – 11.0 has no optional reads.', 'named');
  });

  check('the write path refuses currentValue', () => {
    const { id, model } = open_(SIMPLE);
    const capacity = deepClone(model()['projection-definitions'].CourseCapacity);
    let refused = null;
    try {
      updateDefinition('projection-definition', id, 'CourseCapacity',
        { ...capacity, handlers: [{ event: 'CourseDefined', operation: 'set', value: { currentValue: true } }] });
    } catch (error) { refused = error.message; }
    eq(refused, 'Projection "CourseCapacity" sets a value from currentValue – 11.0 has no currentValue.', 'named');
  });
}


// ---------------------------------------------------------------
// Steps (11.0): one list, run top-down; the two lists before it are
// lifted on import, and refused on the write path.
// ---------------------------------------------------------------
{
  const earlier = () => {
    const envelope = deepClone(buildShareEnvelope(build(SIMPLE), []));
    for (const command of envelope.commandDefinitions) {
      Object.assign(command, sandbox.commandLists(command));
      delete command.steps;
    }
    return envelope;
  };

  check('a document with conditions and publishes imports as steps – the rules, then the emissions', () => {
    const shipped = build(SIMPLE);
    resetStore();
    const { modelId, skipped } = importModelFromEnvelope(earlier());
    eq(skipped, [], 'nothing skipped');
    const model = sandbox.projectState()[modelId];
    for (const [name, body] of Object.entries(shipped['command-definitions'])) {
      eq(model['command-definitions'][name].steps, body.steps, `${name}, losslessly`);
    }
    const subscribe = model['command-definitions'].SubscribeStudentToCourse.steps;
    eq(subscribe.map(sandbox.stepKind), ['rule', 'rule', 'rule', 'rule', 'rule', 'emit'], 'in the order they evaluated');
    const tenFive = earlier();
    tenFive.dcbModelVersion = '10.0';
    tenFive.$schema = 'https://dcb.events/schemas/model/v10.json';
    tenFive.entityDefinitions = [];
    delete tenFive.groupDefinitions;
    resetStore();
    const tenFiveId = importModelFromEnvelope(tenFive).modelId;
    const lifted = sandbox.projectState()[tenFiveId];
    eq(lifted['command-definitions'].DefineCourse.steps, shipped['command-definitions'].DefineCourse.steps, 'a 10.x one too');
  });

  check('the write path refuses the two lists, and steps it cannot hold', () => {
    const { id, model } = open_(SIMPLE);
    const refused = (body) => {
      try { sandbox.updateDefinition('command-definition', id, 'ArchiveCourse', body); } catch (error) { return error.message; }
      return null;
    };
    const body = model()['command-definitions'].ArchiveCourse;
    eq(refused({ ...body, conditions: [] }), 'A command\'s "conditions" is gone – 11.0 says its rules and emissions in order, as "steps".', 'conditions');
    eq(refused({ ...body, steps: [1] }), 'A Command Definition\'s "steps" must hold objects – got 1.', 'a step that is no object');
    eq(refused({ ...body, steps: [{ branches: [{ condition: {}, steps: 'x' }] }] }),
      'A command\'s branch arm\'s "steps" must be a list.', 'an arm whose steps are no list');
  });

  check('the pages edit the top-level rules and emissions, and leave a branch where it is', () => {
    const branch = { branches: [{ condition: { leftHandSide: true, predicate: 'isTrue' }, steps: [{ reject: 'No' }] }] };
    const rule = (n) => ({ condition: { leftHandSide: n, predicate: 'equals', rightHandSide: n }, rejection: 'r' + n });
    const emit = { name: 'E', parameters: {} };
    const steps = [rule(1), branch, rule(2), emit];
    const { conditions, publishes } = sandbox.commandLists({ steps });
    eq(conditions.map((c) => c.rejection), ['r1', 'r2'], 'the rules, flat');
    eq(sandbox.withCommandLists(steps, conditions, publishes), steps, 'unchanged lists, unchanged steps');
    eq(sandbox.withCommandLists(steps, [conditions[1], conditions[0]], publishes).map((s) => s.rejection || s.branches || s.name),
      ['r2', branch.branches, 'r1', 'E'], 'reordered into the same slots, the branch kept between');
    eq(sandbox.withCommandLists(steps, [...conditions, { ...rule(3).condition, rejection: 'r3' }], publishes).map((s) => s.rejection || s.name || 'branch'),
      ['r1', 'branch', 'r2', 'r3', 'E'], 'a new rule after the last');
    eq(sandbox.withCommandLists(steps, [conditions[0]], []).map((s) => s.rejection || 'branch'), ['r1', 'branch'],
      'removing gives up the last slots, never the branch');
  });

  check('a binding read with an unset tag is never made behind a rule that refuses', () => {
    const { id, model } = open_(SIMPLE);
    addDefinition('command-definition', id, 'Probe', {
      properties: [{ name: 'courseId', propertyType: 'CourseId', isOptional: true, isList: false }],
      boundary: [{ alias: 'cap', projection: 'CourseCapacity', tags: { courseId: { parameterName: 'courseId' } } }],
      conditions: [
        { leftHandSide: { parameterName: 'courseId' }, predicate: 'isNotEmpty', rejection: 'No course' },
        { leftHandSide: { alias: 'cap' }, predicate: 'greaterThan', rightHandSide: 0, rejection: 'No seats' },
      ],
      publishes: [{ name: 'CourseArchived', parameters: { courseId: { parameterName: 'courseId' } } }],
    });
    eq(sandbox.modelAdvisories(model()).filter((a) => a.name === 'Probe'), [], 'the require narrows the optional tag');
    const run = evaluateCommand(model(), [], 'Probe', {});
    eq([run.outcome, run.failedRule.rejection, run.failedRule.path], ['rejected', 'No course', [0]], 'refused by the first');
    eq(run.reads, {}, 'and the alias was never read');
    const ported = evaluateCommand(model(), () => [], 'Probe', {});
    eq(ported.query, [], 'so its append condition covers nothing');
  });
}

// ---------------------------------------------------------------
// Conditional handlers (11.0): `on E { if … => op  else … }`. Separate
// ifs all apply in order, an else chain its first match; a condition
// reads the event and the projection's own tags, and filters the fold,
// never the query.
// ---------------------------------------------------------------
{
  const one = (name, propertyType) => ({ name, propertyType, isOptional: false, isList: false });
  const eventField = (eventProperty, property) => (property === undefined ? { eventProperty } : { eventProperty, property });
  const is = (left, right, negate) => ({ leftHandSide: left, predicate: 'equals', rightHandSide: right, ...(negate ? { negate: true } : {}) });
  const tag = (name) => ({ parameterName: name });
  const arm = (condition, operation, value) => ({ condition, operation, value });
  const balanceHandler = {
    event: 'MoneyTransferred',
    steps: [
      { branches: [arm(is(eventField('from'), tag('accountId')), 'decrement', eventField('amount'))] },
      { branches: [arm(is(eventField('to'), tag('accountId')), 'increment', eventField('amount'))] },
    ],
  };
  const openBank = () => {
    const { id, model } = openBlank('Bank');
    addDefinition('custom-type-definition', id, 'AccountId', { schema: { type: 'string' }, isTag: true });
    addDefinition('custom-type-definition', id, 'Address', { properties: [one('city', 'string')] });
    addDefinition('custom-type-definition', id, 'State', { schema: { type: 'string', enum: ['released', 'booked'] } });
    addTaggedEvent(id, 'MoneyTransferred', { properties: [one('from', 'AccountId'), one('to', 'AccountId'), one('amount', 'integer')] });
    addTaggedEvent(id, 'AccountMoved', { properties: [one('accountId', 'AccountId'), one('address', 'Address')] });
    addTaggedEvent(id, 'SeatsMarked', { properties: [one('accountId', 'AccountId'), one('seats', 'integer')] });
    addDefinition('projection-definition', id, 'Balance', {
      tags: [{ name: 'accountId', tagType: 'AccountId' }], valueType: 'integer', isList: false, initialValue: 0,
      handlers: [balanceHandler],
    });
    addDefinition('command-definition', id, 'Withdraw', {
      properties: [one('accountId', 'AccountId'), one('amount', 'integer')],
      boundary: [],
      steps: [
        { condition: is({ projection: 'Balance', tags: { accountId: tag('accountId') } }, 0, true), rejection: 'Empty' },
        { name: 'MoneyTransferred', parameters: { from: tag('accountId'), to: tag('accountId'), amount: tag('amount') } },
      ],
    });
    return { id, model };
  };
  const transfer = (from, to, amount) => ({ type: 'MoneyTransferred', data: { from, to, amount } });
  const balance = (model, log, accountId) => foldProjection(model, log, 'Balance', { tags: { accountId } });

  check('separate ifs all apply: a transfer moves both balances, a self-transfer nets 0', () => {
    const { model } = openBank();
    const log = [transfer('a1', 'a2', 30), transfer('a2', 'a1', 5)];
    eq([balance(model(), log, 'a1'), balance(model(), log, 'a2')], [-25, 25], 'each side by its own branch');
    eq(balance(model(), [transfer('a1', 'a1', 40)], 'a1'), 0, 'decremented, then incremented');
    eq(advisedOtherwise(model()), [], 'the double tag is cleared by the conditions');
  });

  check('an else chain applies its first match only', () => {
    const { id, model } = openBank();
    addDefinition('projection-definition', id, 'Reservation', {
      tags: [{ name: 'accountId', tagType: 'AccountId' }], valueType: 'State', isList: false, initialValue: null,
      handlers: [{ event: 'SeatsMarked', steps: [{
        branches: [
          arm(is(eventField('seats'), 0), 'set', { enumMember: 'released' }),
          arm(is(eventField('seats'), 0), 'set', { enumMember: 'booked' }),
        ],
        otherwise: { operation: 'set', value: { enumMember: 'booked' } },
      }] }],
    });
    const fold = (seats) => foldProjection(model(), [{ type: 'SeatsMarked', data: { accountId: 'a1', seats } }],
      'Reservation', { tags: { accountId: 'a1' } });
    eq([fold(0), fold(3)], ['released', 'booked'], 'the literal decides; the second arm never runs after the first');
  });

  check('a condition reads a nested field, and joins with or', () => {
    const { id, model } = openBank();
    addDefinition('projection-definition', id, 'Moves', {
      tags: [{ name: 'accountId', tagType: 'AccountId' }], valueType: 'integer', isList: false, initialValue: 0,
      handlers: [{ event: 'AccountMoved', steps: [{ branches: [arm(
        { any: [is(eventField('address', 'city'), 'Berlin'), is(eventField('address', 'city'), 'Hamburg')] },
        'increment', 1)] }] }],
    });
    const moved = (city) => ({ type: 'AccountMoved', data: { accountId: 'a1', address: { city } } });
    eq(foldProjection(model(), [moved('Berlin'), moved('Paris'), moved('Hamburg')], 'Moves', { tags: { accountId: 'a1' } }), 2,
      'Berlin and Hamburg, not Paris');
    eq(advisedOtherwise(model()), [], 'advisory-clean');
  });

  check('a condition filters the fold, never the query', () => {
    const { id, model } = openBank();
    const conditional = sandbox.deriveDcb(model(), model()['command-definitions'].Withdraw).items;
    updateDefinition('projection-definition', id, 'Balance', {
      ...model()['projection-definitions'].Balance,
      handlers: [{ event: 'MoneyTransferred', operation: 'increment', value: eventField('amount') }],
    });
    const plain = sandbox.deriveDcb(model(), model()['command-definitions'].Withdraw).items;
    eq(conditional, plain, 'the same items, conditions or not');
    eq(conditional.map((item) => [item.types, item.tags.length]), [[['MoneyTransferred'], 1]],
      'one item: the event type, by the one tag – every transfer naming the account, either side');
  });

  check('the two-carriers refusal fires without conditions and names the condition first', () => {
    const { id, model } = openBank();
    updateDefinition('projection-definition', id, 'Balance', {
      ...model()['projection-definitions'].Balance,
      handlers: [{ event: 'MoneyTransferred', operation: 'increment', value: eventField('amount') }],
    });
    const found = sandbox.modelAdvisories(model()).map((a) => a.message).join('; ');
    eq(/cannot tell them apart\. Give its handler a condition on one of them \(if event\.data\.from == accountId/.test(found), true, found);
  });

  check('a branch without a carrying field keeps the refusal', () => {
    const { id, model } = openBank();
    const unguarded = deepClone(balanceHandler);
    unguarded.steps.push({ branches: [arm(is(eventField('amount'), 0), 'set', 0)] });
    updateDefinition('projection-definition', id, 'Balance', { ...model()['projection-definitions'].Balance, handlers: [unguarded] });
    const found = sandbox.modelAdvisories(model()).map((a) => a.message).join('; ');
    eq(/cannot tell them apart/.test(found), true, 'one chain tests no carrying field: ' + found);
  });

  check('a condition reads only the event and the projection\'s own tags', () => {
    const { id, model } = openBank();
    const advised = (condition) => {
      updateDefinition('projection-definition', id, 'Balance', {
        ...model()['projection-definitions'].Balance,
        handlers: [{ event: 'MoneyTransferred', steps: [{ branches: [arm({ all: [is(eventField('from'), tag('accountId')), condition] }, 'increment', 1)] }] }],
      });
      return sandbox.modelAdvisories(model()).map((a) => a.message).join('; ');
    };
    eq(/"nope", which is no tag of projection "Balance"/.test(advised(is(eventField('from'), tag('nope')))), true, 'an unknown name');
    eq(/"MoneyTransferred" does not carry "wrong"/.test(advised(is(eventField('wrong'), tag('accountId')))), true, 'an unknown field');
    eq(/compares with == or !=/.test(advised({ leftHandSide: eventField('amount'), predicate: 'greaterThan', rightHandSide: 1 })), true,
      'an ordering');
    eq(/reads the event and the projection's tags/.test(advised(is({ projection: 'Balance', tags: {} }, 1))), true, 'a read');
  });

  check('renaming an event field, a record field, a tag or a member rewrites the conditions', () => {
    const { id, model } = openBank();
    addDefinition('projection-definition', id, 'Moves', {
      tags: [{ name: 'accountId', tagType: 'AccountId' }], valueType: 'integer', isList: false, initialValue: 0,
      handlers: [{ event: 'AccountMoved', steps: [{ branches: [arm(is(eventField('address', 'city'), 'Berlin'), 'increment', 1)] }] }],
    });
    renameMember('event-definition', id, 'MoneyTransferred', 'property', 'from', 'source');
    renameMember('projection-definition', id, 'Balance', 'tag', 'accountId', 'account');
    renameMember('custom-type-definition', id, 'Address', 'field', 'city', 'town');
    const steps = model()['projection-definitions'].Balance.handlers[0].steps;
    eq(steps[0].branches[0].condition, is(eventField('source'), tag('account')), 'the field and the tag');
    eq(steps[1].branches[0].condition.rightHandSide, tag('account'), 'every chain');
    eq(model()['projection-definitions'].Moves.handlers[0].steps[0].branches[0].condition.leftHandSide,
      eventField('address', 'town'), 'the record field');
    eq(advisedOtherwise(model()), [], 'still advisory-clean');
    eq(foldProjection(model(), [{ type: 'MoneyTransferred', data: { source: 'a1', to: 'a2', amount: 7 } }], 'Balance',
      { tags: { account: 'a1' } }), -7, 'and still folds');
  });

  check('renaming a group\'s tag moves its projections\' conditions, derived reads and every read of them', () => {
    const { id, model } = openBank();
    sandbox.createGroup(id, 'Account', { name: 'accountId', tagType: 'AccountId' });
    sandbox.addGroupProjection(id, 'Account', 'net', { valueType: 'integer', isList: false, initialValue: 0, handlers: [balanceHandler] });
    sandbox.addGroupProjection(id, 'Account', 'mirrors', { valueType: 'boolean', isList: false,
      derived: { leftHandSide: { projection: 'Balance', tags: { accountId: tag('accountId') } }, predicate: 'equals',
        rightHandSide: { projection: 'net' } } });
    addDefinition('command-definition', id, 'Probe', {
      properties: [one('accountId', 'AccountId')],
      boundary: [{ alias: 'account', group: 'Account', tags: { accountId: tag('accountId') } }],
      steps: [
        { condition: is({ alias: 'account', property: 'net' }, 0, true), rejection: 'Empty' },
        { condition: is({ projection: 'Account.mirrors', tags: { accountId: tag('accountId') } }, true), rejection: 'Odd' },
        { name: 'MoneyTransferred', parameters: { from: tag('accountId'), to: tag('accountId'), amount: 0 } },
      ],
    });
    addDefinition('projection-scenario-definition', id, 'net-1', { projection: 'Account.net',
      tags: { accountId: 'a1' }, given: [], then: 0 });
    renameMember('group-definition', id, 'Account', 'tag', 'accountId', 'account');
    const group = model()['group-definitions'].Account;
    eq(group.tag, { name: 'account', tagType: 'AccountId' }, 'declared');
    const [net, mirrors] = group.projections;
    eq(net.handlers[0].steps.map((s) => s.branches[0].condition.rightHandSide), [tag('account'), tag('account')],
      'a branched handler\'s conditions');
    eq(mirrors.derived.leftHandSide.tags, { accountId: tag('account') }, 'what a derived one passes on');
    const probe = model()['command-definitions'].Probe;
    eq(probe.boundary[0].tags, { account: tag('accountId') }, 'a group binding');
    eq(probe.steps[1].condition.leftHandSide.tags, { account: tag('accountId') }, 'a read in place');
    eq(model()['projection-scenario-definitions']['net-1'].tags, { account: 'a1' }, 'a projection scenario');
    eq(advisedOtherwise(model()), [], 'nothing left dangling');
    eq(foldProjection(model(), [transfer('a1', 'a2', 7)], 'Account.net', { tags: { account: 'a1' } }), -7, 'and it still folds');
  });

  check('renaming an enum member rewrites a condition comparing a field of that enum', () => {
    const { id, model } = openBank();
    addTaggedEvent(id, 'StateSet', { properties: [one('accountId', 'AccountId'), one('state', 'State')] });
    addDefinition('projection-definition', id, 'Booked', {
      tags: [{ name: 'accountId', tagType: 'AccountId' }], valueType: 'integer', isList: false, initialValue: 0,
      handlers: [{ event: 'StateSet', steps: [{ branches: [arm(is(eventField('state'), { enumMember: 'booked' }), 'increment', 1)] }] }],
    });
    renameMember('custom-type-definition', id, 'State', 'member', 'booked', 'taken');
    eq(model()['projection-definitions'].Booked.handlers[0].steps[0].branches[0].condition.rightHandSide,
      { enumMember: 'taken' }, 'the member follows');
    eq(advisedOtherwise(model()), [], 'advisory-clean');
    eq(foldProjection(model(), [{ type: 'StateSet', data: { accountId: 'a1', state: 'taken' } }], 'Booked',
      { tags: { accountId: 'a1' } }), 1, 'and it still matches');
  });

  check('two independent ifs that both set may both match – advised', () => {
    const { id, model } = openBank();
    addDefinition('projection-definition', id, 'LastSide', {
      tags: [{ name: 'accountId', tagType: 'AccountId' }], valueType: 'string', isList: false, initialValue: null,
      handlers: [{ event: 'MoneyTransferred', steps: [
        { branches: [arm(is(eventField('from'), tag('accountId')), 'set', 'from')] },
        { branches: [arm(is(eventField('to'), tag('accountId')), 'set', 'to')] },
      ] }],
    });
    const found = sandbox.modelAdvisories(model()).map((a) => a.message).join('; ');
    eq(/may both match .*the last one wins/.test(found), true, found);
    eq(foldProjection(model(), [transfer('a1', 'a1', 1)], 'LastSide', { tags: { accountId: 'a1' } }), 'to', 'and it does');
  });
}


// ---------------------------------------------------------------
// Open tags, collection functions and record values (11.0): `P(x, *)`
// reads every present instance of P matching the bound tags, only
// inside a collection function; a projection may hold a record its
// handlers replace whole, and a read gives one of its fields.
// ---------------------------------------------------------------
{
  const one = (name, propertyType, extra = {}) => ({ name, propertyType, isOptional: false, isList: false, ...extra });
  const param = (name) => ({ parameterName: name });
  const open = { open: true };
  const seatsRead = (courseId = param('courseId')) => ({ projection: 'ReservationSeats', tags: { courseId, reservationId: open } });
  const collect = (fn, read, where) => ({ collect: fn, read, ...(where ? { where } : {}) });
  const openCourses = () => {
    const { id, model } = openBlank('Seats');
    addDefinition('custom-type-definition', id, 'CourseId', { schema: { type: 'string' }, isTag: true });
    addDefinition('custom-type-definition', id, 'ReservationId', { schema: { type: 'string' }, isTag: true });
    addDefinition('custom-type-definition', id, 'Seats', { schema: { type: 'integer' } });
    addTaggedEvent(id, 'SeatsWereReserved', { properties: [one('courseId', 'CourseId'), one('reservationId', 'ReservationId'),
      one('numberOfSeatsReserved', 'Seats')] });
    addTaggedEvent(id, 'SeatReservationWasCancelled', { properties: [one('courseId', 'CourseId'), one('reservationId', 'ReservationId')] });
    addDefinition('projection-definition', id, 'ReservationSeats', {
      tags: [{ name: 'courseId', tagType: 'CourseId' }, { name: 'reservationId', tagType: 'ReservationId' }],
      valueType: 'Seats', isList: false, initialValue: 0,
      handlers: [
        { event: 'SeatsWereReserved', operation: 'set', value: { eventProperty: 'numberOfSeatsReserved' } },
        { event: 'SeatReservationWasCancelled', operation: 'set', value: 0 },
      ],
    });
    addDefinition('projection-definition', id, 'CourseSeatsReserved', {
      tags: [{ name: 'courseId', tagType: 'CourseId' }], valueType: 'integer', isList: false,
      derived: { leftHandSide: collect('sum', seatsRead()) },
    });
    addDefinition('command-definition', id, 'ReserveSeats', {
      properties: [one('courseId', 'CourseId'), one('reservationId', 'ReservationId'), one('seats', 'Seats')],
      boundary: [],
      steps: [
        { condition: { leftHandSide: collect('sum', seatsRead()), predicate: 'lessThan', rightHandSide: 10 }, rejection: 'Course is full' },
        { name: 'SeatsWereReserved', parameters: { courseId: param('courseId'), reservationId: param('reservationId'),
          numberOfSeatsReserved: param('seats') } },
      ],
    });
    return { id, model };
  };
  const reserve = (reservationId, seats, courseId = 'c1') =>
    ({ type: 'SeatsWereReserved', data: { courseId, reservationId, numberOfSeatsReserved: seats } });
  const cancel = (reservationId, courseId = 'c1') => ({ type: 'SeatReservationWasCancelled', data: { courseId, reservationId } });
  const courseLog = [reserve('r1', 3), reserve('r2', 2), reserve('r9', 7, 'c2'), cancel('r1')];

  check('an open read sums every present instance, and its boundary keeps only the bound tags', () => {
    const { model } = openCourses();
    eq(advisedOtherwise(model()), [], 'advisory-clean');
    eq(foldProjection(model(), courseLog, 'CourseSeatsReserved', { tags: { courseId: 'c1' } }), 2, 'r2 alone, r1 cancelled');
    eq(foldProjection(model(), courseLog, 'CourseSeatsReserved', { tags: { courseId: 'c3' } }), 0, 'an empty sum is 0');
    const items = sandbox.deriveDcb(model(), model()['command-definitions'].ReserveSeats).items;
    eq(items.map((item) => [item.tags, item.types]),
      [[['CourseId:{courseId}'], ['SeatReservationWasCancelled', 'SeatsWereReserved']]], 'one item, by CourseId alone');
    const ported = evaluateCommand(model(), (query) => courseLog.filter((e) => query.some((item) =>
      item.types.includes(e.type) && item.tags.every((t) => tagsOfEvent(model(), e.type, e.data).includes(t)))),
    'ReserveSeats', { courseId: 'c1', reservationId: 'r3', seats: 1 });
    eq(ported.outcome, 'published', 'decided');
    eq(ported.query, [{ tags: ['CourseId:c1'], types: ['SeatReservationWasCancelled', 'SeatsWereReserved'] }],
      'and its append condition covers the course, never a reservation');
    const full = evaluateCommand(model(), [...courseLog, reserve('r4', 8)], 'ReserveSeats', { courseId: 'c1', reservationId: 'r5', seats: 1 });
    eq([full.outcome, full.failedRule.rejection], ['rejected', 'Course is full'], 'a rule reads the sum');
  });

  check('an instance back at its initial value is absent – count counts what is present', () => {
    const { id, model } = openBlank('Shares');
    addDefinition('custom-type-definition', id, 'ContractId', { schema: { type: 'string' }, isTag: true });
    addDefinition('custom-type-definition', id, 'ShareId', { schema: { type: 'string' }, isTag: true });
    addTaggedEvent(id, 'ShareStarted', { properties: [one('contractId', 'ContractId'), one('shareId', 'ShareId')] });
    addTaggedEvent(id, 'ShareEnded', { properties: [one('contractId', 'ContractId'), one('shareId', 'ShareId')] });
    addDefinition('projection-definition', id, 'ShareActive', {
      tags: [{ name: 'contractId', tagType: 'ContractId' }, { name: 'shareId', tagType: 'ShareId' }],
      valueType: 'boolean', isList: false, initialValue: false,
      handlers: [{ event: 'ShareStarted', operation: 'set', value: true }, { event: 'ShareEnded', operation: 'set', value: false }],
    });
    addDefinition('projection-definition', id, 'ActiveShares', {
      tags: [{ name: 'contractId', tagType: 'ContractId' }], valueType: 'integer', isList: false,
      derived: { leftHandSide: collect('count', { projection: 'ShareActive', tags: { contractId: param('contractId'), shareId: open } }) },
    });
    const ev = (type, shareId) => ({ type, data: { contractId: 'k1', shareId } });
    const log = [ev('ShareStarted', 's1'), ev('ShareStarted', 's2'), ev('ShareEnded', 's1')];
    eq(foldProjection(model(), log, 'ActiveShares', { tags: { contractId: 'k1' } }), 1, 'started twice, ended once');
    eq(advisedOtherwise(model()), [], 'advisory-clean');
  });

  check('an event without the open tag\'s value belongs to no instance', () => {
    const { id, model } = openCourses();
    addTaggedEvent(id, 'SeatsAdjusted', { properties: [one('courseId', 'CourseId'),
      one('reservationId', 'ReservationId', { isOptional: true }), one('seats', 'Seats')] });
    const body = deepClone(model()['projection-definitions'].ReservationSeats);
    body.handlers.push({ event: 'SeatsAdjusted', operation: 'set', value: { eventProperty: 'seats' } });
    updateDefinition('projection-definition', id, 'ReservationSeats', body);
    const log = [reserve('r1', 3), { type: 'SeatsAdjusted', data: { courseId: 'c1', reservationId: null, seats: 5 } }];
    eq(foldProjection(model(), log, 'CourseSeatsReserved', { tags: { courseId: 'c1' } }), 3, 'the null one counts nowhere');
  });

  check('each collection function, and what it gives over nothing', () => {
    const { id, model } = openCourses();
    const derive = (name, valueType, derived) => addDefinition('projection-definition', id, name, {
      tags: [{ name: 'courseId', tagType: 'CourseId' }], valueType, isList: false, derived });
    const big = { leftHandSide: { instanceValue: true }, predicate: 'greaterThan', rightHandSide: 2 };
    derive('Count', 'integer', { leftHandSide: collect('count', seatsRead()) });
    derive('Min', 'integer', { leftHandSide: collect('min', seatsRead()) });
    derive('Max', 'integer', { leftHandSide: collect('max', seatsRead()) });
    addDefinition('custom-type-definition', id, 'Ratio', { schema: { type: 'number' } });
    derive('Average', 'Ratio', { leftHandSide: collect('average', seatsRead()) });
    derive('AnyBig', 'boolean', { leftHandSide: collect('any', seatsRead(), big) });
    derive('AllBig', 'boolean', { leftHandSide: collect('all', seatsRead(), big) });
    derive('AnyAtAll', 'boolean', { leftHandSide: collect('any', seatsRead()) });
    derive('AllAtAll', 'boolean', { leftHandSide: collect('all', seatsRead()) });
    derive('SumBig', 'integer', { leftHandSide: collect('sum', seatsRead(), big) });
    eq(advisedOtherwise(model()), [], 'advisory-clean');
    const log = [reserve('r1', 3), reserve('r2', 2), reserve('r3', 5)];
    const at = (name, courseId = 'c1', events = log) => foldProjection(model(), events, name, { tags: { courseId } });
    eq(['Count', 'Min', 'Max', 'Average', 'AnyBig', 'AllBig', 'AnyAtAll', 'AllAtAll', 'SumBig'].map((n) => at(n)),
      [3, 2, 5, 10 / 3, true, false, true, true, 8], 'over three reservations');
    eq(['Count', 'Min', 'Max', 'Average', 'AnyBig', 'AllBig', 'AnyAtAll', 'AllAtAll', 'SumBig', 'CourseSeatsReserved'].map((n) => at(n, 'c9')),
      [0, null, null, null, false, true, false, true, 0, 0], 'and over none');
  });

  check('a where reads value, a record value\'s field, and a parameter', () => {
    const { id, model } = openCourses();
    addDefinition('command-definition', id, 'Probe', {
      properties: [one('courseId', 'CourseId'), one('least', 'Seats')],
      boundary: [],
      steps: [
        { condition: { leftHandSide: collect('count', seatsRead(), { all: [
          { leftHandSide: { instanceValue: true }, predicate: 'greaterThanOrEquals', rightHandSide: param('least') },
          { leftHandSide: { instanceValue: true }, predicate: 'lessThan', rightHandSide: 100 },
        ] }), predicate: 'lessThan', rightHandSide: 2 }, rejection: 'Too many big ones' },
        { name: 'SeatReservationWasCancelled', parameters: { courseId: param('courseId'), reservationId: { tagType: 'ReservationId', tagValue: 'x' } } },
      ],
    });
    eq(sandbox.modelAdvisories(model()).filter((a) => a.name === 'Probe'), [], 'advisory-clean');
    const log = [reserve('r1', 3), reserve('r2', 4), reserve('r3', 1)];
    eq(evaluateCommand(model(), log, 'Probe', { courseId: 'c1', least: 3 }).outcome, 'rejected', 'two with 3 or more');
    eq(evaluateCommand(model(), log, 'Probe', { courseId: 'c1', least: 4 }).outcome, 'published', 'one with 4 or more');
  });

  const openAddresses = () => {
    const { id, model } = openBlank('Addresses');
    addDefinition('custom-type-definition', id, 'CustomerId', { schema: { type: 'string' }, isTag: true });
    addDefinition('custom-type-definition', id, 'Address', { properties: [one('street', 'string'), one('city', 'string')] });
    addTaggedEvent(id, 'CustomerMoved', { properties: [one('customerId', 'CustomerId'), one('address', 'Address')] });
    addTaggedEvent(id, 'CustomerRelocated', { properties: [one('customerId', 'CustomerId'), one('street', 'string'), one('city', 'string')] });
    addTaggedEvent(id, 'ParcelSent', { properties: [one('customerId', 'CustomerId'), one('city', 'string')] });
    addDefinition('projection-definition', id, 'CustomerAddress', {
      tags: [{ name: 'customerId', tagType: 'CustomerId' }], valueType: 'Address', isList: false, initialValue: null,
      handlers: [
        { event: 'CustomerMoved', operation: 'set', value: { eventProperty: 'address' } },
        { event: 'CustomerRelocated', operation: 'set', value: { record: { street: { eventProperty: 'street' }, city: { eventProperty: 'city' } } } },
      ],
    });
    addDefinition('command-definition', id, 'SendParcel', {
      properties: [one('customerId', 'CustomerId'), one('city', 'string')],
      boundary: [{ alias: 'address', projection: 'CustomerAddress', tags: { customerId: param('customerId') } }],
      steps: [
        { condition: { leftHandSide: { alias: 'address', field: 'city' }, predicate: 'equals', rightHandSide: param('city') }, rejection: 'Wrong city' },
        { condition: { leftHandSide: { projection: 'CustomerAddress', tags: { customerId: param('customerId') }, field: 'street' },
          predicate: 'isNotEmpty' }, rejection: 'No street' },
        { name: 'ParcelSent', parameters: { customerId: param('customerId'), city: { alias: 'address', field: 'city' } } },
      ],
    });
    return { id, model };
  };

  check('a record value is set whole, and a rule and an emission read one of its fields', () => {
    const { id, model } = openAddresses();
    eq(advisedOtherwise(model()), [], 'advisory-clean');
    const log = [{ type: 'CustomerMoved', data: { customerId: 'u1', address: { street: 'Main 1', city: 'Berlin' } } }];
    eq(foldProjection(model(), log, 'CustomerAddress', { tags: { customerId: 'u1' } }), { street: 'Main 1', city: 'Berlin' }, 'whole');
    const relocated = [...log, { type: 'CustomerRelocated', data: { customerId: 'u1', street: 'Elm 2', city: 'Hamburg' } }];
    eq(foldProjection(model(), relocated, 'CustomerAddress', { tags: { customerId: 'u1' } }), { street: 'Elm 2', city: 'Hamburg' },
      'from a record of event fields');
    const sent = evaluateCommand(model(), log, 'SendParcel', { customerId: 'u1', city: 'Berlin' });
    eq([sent.outcome, sent.events[0].data.city], ['published', 'Berlin'], 'the field, in a rule and an emission');
    eq(evaluateCommand(model(), log, 'SendParcel', { customerId: 'u1', city: 'Paris' }).outcome, 'rejected', 'and decides');
    const items = sandbox.deriveDcb(model(), model()['command-definitions'].SendParcel).items;
    eq(items.map((item) => [item.alias, item.tags]), [['address', ['CustomerId:{customerId}']], [null, ['CustomerId:{customerId}']]],
      'a field is read by the read it is taken from');
    addDefinition('projection-definition', id, 'CustomerCity', {
      tags: [{ name: 'customerId', tagType: 'CustomerId' }], valueType: 'string', isList: false,
      derived: { leftHandSide: { projection: 'CustomerAddress', tags: { customerId: param('customerId') }, field: 'city' } },
    });
    eq(foldProjection(model(), log, 'CustomerCity', { tags: { customerId: 'u1' } }), 'Berlin', 'and a derived projection');
    eq(advisedOtherwise(model()), [], 'still advisory-clean');
  });

  check('a record value set by parts is refused, saying it is set whole', () => {
    const { id, model } = openAddresses();
    const body = deepClone(model()['projection-definitions'].CustomerAddress);
    body.handlers[1] = { event: 'CustomerRelocated', operation: 'set', value: { eventProperty: 'city' } };
    updateDefinition('projection-definition', id, 'CustomerAddress', body);
    const found = sandbox.modelAdvisories(model()).map((a) => a.message).join('; ');
    eq(/sets it to "city", a string – a record is replaced whole/.test(found), true, found);
    body.handlers[1] = { event: 'CustomerRelocated', operation: 'set', value: { record: { city: { eventProperty: 'city' } } } };
    updateDefinition('projection-definition', id, 'CustomerAddress', body);
    const partial = sandbox.modelAdvisories(model()).map((a) => a.message).join('; ');
    eq(/leaves out "street" – a record is replaced whole/.test(partial), true, partial);
  });

  check('an open read outside a collection function, and one leaving every tag open, are advised', () => {
    const { id, model } = openCourses();
    const body = deepClone(model()['command-definitions'].ReserveSeats);
    body.steps[0] = { condition: { leftHandSide: seatsRead(), predicate: 'lessThan', rightHandSide: 10 }, rejection: 'Course is full' };
    updateDefinition('command-definition', id, 'ReserveSeats', body);
    const found = sandbox.modelAdvisories(model()).map((a) => a.message).join('; ');
    eq(/ReservationSeats\(courseId, \*\) leaves a tag open – it is read inside count, sum, min, max, average, any or all/.test(found), true, found);
    let error = '';
    try { evaluateCommand(model(), courseLog, 'ReserveSeats', { courseId: 'c1', reservationId: 'r3', seats: 1 }); } catch (e) { error = e.message; }
    eq(/leaves a tag open/.test(error), true, `and evaluation refuses it: ${error}`);
    addDefinition('projection-definition', id, 'Everything', {
      tags: [{ name: 'courseId', tagType: 'CourseId' }], valueType: 'integer', isList: false,
      derived: { leftHandSide: collect('sum', { projection: 'ReservationSeats', tags: { courseId: open, reservationId: open } }) },
    });
    const all = sandbox.modelAdvisories(model()).map((a) => a.message).join('; ');
    eq(/ReservationSeats\(\*, \*\) leaves every tag open – at least one stays bound/.test(all), true, all);
  });
}


// ---------------------------------------------------------------
// Fan-out emits (11.0): `for each x in source` runs its steps once per
// element of an open read, a list projection or a list parameter, in
// source order, inside the command's one append.
// ---------------------------------------------------------------
{
  const one = (name, propertyType, extra = {}) => ({ name, propertyType, isOptional: false, isList: false, ...extra });
  const many = (name, propertyType) => one(name, propertyType, { isList: true });
  const param = (name) => ({ parameterName: name });
  const open = { open: true };
  const tag = (name, tagType) => ({ name, tagType });
  const activeShares = (customerId = param('customerId')) => ({ projection: 'ShareActiveAsOwner', tags: { ownerId: customerId, shareId: open } });
  const shareContract = (shareId = param('shareId')) => ({ projection: 'ShareContract', tags: { shareId } });
  const unread = () => ({ projection: 'UnreadNotificationIds', tags: { customerId: param('customerId') } });
  const ended = (reason = 'ownerAccountDeleted') => ({ name: 'ContractShareEnded', parameters: {
    ownerId: param('customerId'), shareId: param('shareId'), contractId: shareContract(), reason } });
  const markRead = { name: 'NotificationWasMarkedAsRead', parameters: { notificationId: param('notificationId'), customerId: param('customerId') } };
  const openPortal = () => {
    const { id, model } = openBlank('Portal');
    for (const type of ['CustomerId', 'ShareId', 'ContractId', 'NotificationId']) {
      addDefinition('custom-type-definition', id, type, { schema: { type: 'string' }, isTag: true });
    }
    addDefinition('custom-type-definition', id, 'ShareInfo', { properties: [one('contractId', 'ContractId'), one('note', 'string')] });
    addTaggedEvent(id, 'CustomerRegistered', { properties: [one('customerId', 'CustomerId')] });
    addTaggedEvent(id, 'CustomerWasDeleted', { properties: [one('customerId', 'CustomerId')] });
    addTaggedEvent(id, 'ContractShareStarted', { properties: [one('ownerId', 'CustomerId'), one('shareId', 'ShareId'),
      one('contractId', 'ContractId'), one('note', 'string')] });
    addTaggedEvent(id, 'ContractShareEnded', { properties: [one('ownerId', 'CustomerId'), one('shareId', 'ShareId'),
      one('contractId', 'ContractId'), one('reason', 'string')] });
    addTaggedEvent(id, 'NotificationSent', { properties: [one('customerId', 'CustomerId'), one('notificationId', 'NotificationId')] });
    addTaggedEvent(id, 'NotificationWasMarkedAsRead', { properties: [one('notificationId', 'NotificationId'), one('customerId', 'CustomerId')] });
    addDefinition('projection-definition', id, 'CustomerExists', {
      tags: [tag('customerId', 'CustomerId')], valueType: 'boolean', isList: false, initialValue: false,
      handlers: [{ event: 'CustomerRegistered', operation: 'set', value: true }, { event: 'CustomerWasDeleted', operation: 'set', value: false }],
    });
    addDefinition('projection-definition', id, 'ShareActiveAsOwner', {
      tags: [tag('ownerId', 'CustomerId'), tag('shareId', 'ShareId')], valueType: 'boolean', isList: false, initialValue: false,
      handlers: [{ event: 'ContractShareStarted', operation: 'set', value: true }, { event: 'ContractShareEnded', operation: 'set', value: false }],
    });
    addDefinition('projection-definition', id, 'ShareContract', {
      tags: [tag('shareId', 'ShareId')], valueType: 'ContractId', isList: false, initialValue: null,
      handlers: [{ event: 'ContractShareStarted', operation: 'set', value: { eventProperty: 'contractId' } }],
    });
    addDefinition('projection-definition', id, 'ShareDetails', {
      tags: [tag('ownerId', 'CustomerId'), tag('shareId', 'ShareId')], valueType: 'ShareInfo', isList: false, initialValue: null,
      handlers: [
        { event: 'ContractShareStarted', operation: 'set', value: { record: { contractId: { eventProperty: 'contractId' }, note: { eventProperty: 'note' } } } },
        { event: 'ContractShareEnded', operation: 'set', value: null },
      ],
    });
    addDefinition('projection-definition', id, 'ShareContractOf', {
      tags: [tag('ownerId', 'CustomerId'), tag('shareId', 'ShareId'), tag('contractId', 'ContractId')],
      valueType: 'boolean', isList: false, initialValue: false,
      handlers: [{ event: 'ContractShareStarted', operation: 'set', value: true }, { event: 'ContractShareEnded', operation: 'set', value: false }],
    });
    addDefinition('projection-definition', id, 'UnreadNotificationIds', {
      tags: [tag('customerId', 'CustomerId')], valueType: 'NotificationId', isList: true, initialValue: [],
      handlers: [
        { event: 'NotificationSent', operation: 'append', value: { eventProperty: 'notificationId' } },
        { event: 'NotificationWasMarkedAsRead', operation: 'remove', value: { eventProperty: 'notificationId' } },
      ],
    });
    addDefinition('command-definition', id, 'DeleteCustomer', {
      properties: [one('customerId', 'CustomerId')], boundary: [],
      steps: [
        { condition: { leftHandSide: { projection: 'CustomerExists', tags: { customerId: param('customerId') } }, predicate: 'isTrue' },
          rejection: 'Customer not found' },
        { name: 'CustomerWasDeleted', parameters: { customerId: param('customerId') } },
        { forEach: ['shareId'], in: activeShares(), steps: [ended()] },
      ],
    });
    addDefinition('command-definition', id, 'MarkNotificationsAsRead', {
      properties: [one('customerId', 'CustomerId'), many('notificationIds', 'NotificationId')], boundary: [],
      steps: [
        { forEach: ['notificationId'], in: param('notificationIds'), steps: [
          { branches: [{ condition: { leftHandSide: unread(), predicate: 'contains', rightHandSide: param('notificationId') }, steps: [markRead] }] },
        ] },
      ],
    });
    addDefinition('command-definition', id, 'MarkAllAsRead', {
      properties: [one('customerId', 'CustomerId')], boundary: [],
      steps: [{ forEach: ['notificationId'], in: unread(), steps: [markRead] }],
    });
    return { id, model };
  };
  const started = (shareId, contractId, ownerId = 'u1', note = '') =>
    ({ type: 'ContractShareStarted', data: { ownerId, shareId, contractId, note } });
  const endedEvent = (shareId, contractId, ownerId = 'u1') =>
    ({ type: 'ContractShareEnded', data: { ownerId, shareId, contractId, reason: 'ownerEnded' } });
  const registered = { type: 'CustomerRegistered', data: { customerId: 'u1' } };
  const sharesLog = [registered, started('s3', 'k3'), started('s1', 'k1'), started('s2', 'k2'), endedEvent('s1', 'k1')];
  const sent = (notificationId) => ({ type: 'NotificationSent', data: { customerId: 'u1', notificationId } });
  const sharesOf = (result) => result.events.map((e) => [e.type, e.data.shareId || e.data.customerId, e.data.contractId]);

  check('a fan-out over an open read emits once per present instance, in first-event order', () => {
    const { model } = openPortal();
    eq(advisedOtherwise(model()), [], 'advisory-clean');
    const result = evaluateCommand(model(), sharesLog, 'DeleteCustomer', { customerId: 'u1' });
    eq(result.outcome, 'published', 'published');
    eq(sharesOf(result), [['CustomerWasDeleted', 'u1', undefined], ['ContractShareEnded', 's3', 'k3'], ['ContractShareEnded', 's2', 'k2']],
      'the deletion, then s3 and s2 – s1 ended already');
    eq(result.events[1].data.reason, 'ownerAccountDeleted', 'the literal');
  });

  check('a fan-out over no element emits nothing from it, without rejecting', () => {
    const { model } = openPortal();
    const result = evaluateCommand(model(), [registered], 'DeleteCustomer', { customerId: 'u1' });
    eq([result.outcome, result.events.map((e) => e.type)], ['published', ['CustomerWasDeleted']], 'the deletion alone');
    const none = evaluateCommand(model(), [], 'MarkAllAsRead', { customerId: 'u1' });
    eq([none.outcome, none.events], ['published', []], 'a command emitting only from a loop publishes nothing');
  });

  check('a fan-out over a list parameter, filtered by an if reading a projection per element', () => {
    const { model } = openPortal();
    const log = [sent('n1'), sent('n2'), sent('n3'), { type: 'NotificationWasMarkedAsRead', data: { notificationId: 'n2', customerId: 'u1' } }];
    const result = evaluateCommand(model(), log, 'MarkNotificationsAsRead', { customerId: 'u1', notificationIds: ['n3', 'n2', 'n9', 'n1'] });
    eq(result.outcome, 'published', 'never refused');
    eq(result.events.map((e) => e.data.notificationId), ['n3', 'n1'], 'the unread ones, in list order');
    const empty = evaluateCommand(model(), log, 'MarkNotificationsAsRead', { customerId: 'u1', notificationIds: [] });
    eq([empty.outcome, empty.events], ['published', []], 'an empty list: nothing');
  });

  check('a fan-out over a list projection', () => {
    const { model } = openPortal();
    const result = evaluateCommand(model(), [sent('n2'), sent('n1')], 'MarkAllAsRead', { customerId: 'u1' });
    eq(result.events.map((e) => e.data.notificationId), ['n2', 'n1'], 'each unread one, in list order');
  });

  check('two open tags bind two names', () => {
    const { id, model } = openPortal();
    addDefinition('command-definition', id, 'EndAll', {
      properties: [one('customerId', 'CustomerId')], boundary: [],
      steps: [{ forEach: ['shareId', 'contractId'], in: { projection: 'ShareContractOf', tags: { ownerId: param('customerId'), shareId: open, contractId: open } },
        steps: [{ name: 'ContractShareEnded', parameters: { ownerId: param('customerId'), shareId: param('shareId'), contractId: param('contractId'), reason: 'all' } }] }],
    });
    eq(sandbox.modelAdvisories(model()).filter((a) => a.name === 'EndAll'), [], 'advisory-clean');
    const result = evaluateCommand(model(), sharesLog, 'EndAll', { customerId: 'u1' });
    eq(sharesOf(result), [['ContractShareEnded', 's3', 'k3'], ['ContractShareEnded', 's2', 'k2']], 'both names, per instance');
  });

  check('value and value.field are the instance\'s value inside the loop', () => {
    const { id, model } = openPortal();
    addDefinition('command-definition', id, 'EndByDetails', {
      properties: [one('customerId', 'CustomerId'), one('note', 'string')], boundary: [],
      steps: [{ forEach: ['shareId'], in: { projection: 'ShareDetails', tags: { ownerId: param('customerId'), shareId: open } }, steps: [
        { branches: [{ condition: { leftHandSide: { instanceValue: true, field: 'note' }, predicate: 'equals', rightHandSide: param('note') },
          steps: [{ name: 'ContractShareEnded', parameters: { ownerId: param('customerId'), shareId: param('shareId'),
            contractId: { instanceValue: true, field: 'contractId' }, reason: 'byNote' } }] }] },
      ] }],
    });
    eq(sandbox.modelAdvisories(model()).filter((a) => a.name === 'EndByDetails'), [], 'advisory-clean');
    const log = [started('s1', 'k1', 'u1', 'a'), started('s2', 'k2', 'u1', 'b'), started('s3', 'k3', 'u1', 'a')];
    const result = evaluateCommand(model(), log, 'EndByDetails', { customerId: 'u1', note: 'a' });
    eq(sharesOf(result), [['ContractShareEnded', 's1', 'k1'], ['ContractShareEnded', 's3', 'k3']], 'value.note filters, value.contractId emits');
    addDefinition('command-definition', id, 'Echo', {
      properties: [one('customerId', 'CustomerId')], boundary: [],
      steps: [{ forEach: ['shareId'], in: activeShares(), steps: [
        { branches: [{ condition: { leftHandSide: { instanceValue: true }, predicate: 'isTrue' },
          steps: [{ name: 'CustomerRegistered', parameters: { customerId: param('customerId') } }] }] }] }],
    });
    eq(sandbox.modelAdvisories(model()).filter((a) => a.name === 'Echo'), [], 'advisory-clean too');
    eq(evaluateCommand(model(), log, 'Echo', { customerId: 'u1' }).events.length, 3, 'value whole, on a boolean');
    sandbox.renameMember('custom-type-definition', id, 'ShareInfo', 'field', 'note', 'remark');
    eq(model()['command-definitions'].EndByDetails.steps[0].steps[0].branches[0].condition.leftHandSide,
      { instanceValue: true, field: 'remark' }, 'a field rename follows value.field');
  });

  check('renaming an enum member follows value compared inside a loop', () => {
    const { id, model } = openPortal();
    addDefinition('custom-type-definition', id, 'Role', { schema: { type: 'string', enum: ['Owner', 'Viewer'] } });
    addDefinition('projection-definition', id, 'ShareRole', {
      tags: [tag('ownerId', 'CustomerId'), tag('shareId', 'ShareId')], valueType: 'Role', isList: false, initialValue: null,
      handlers: [{ event: 'ContractShareStarted', operation: 'set', value: { enumMember: 'Owner' } }],
    });
    addDefinition('command-definition', id, 'EndOwned', {
      properties: [one('customerId', 'CustomerId')], boundary: [],
      steps: [{ forEach: ['shareId'], in: { projection: 'ShareRole', tags: { ownerId: param('customerId'), shareId: open } }, steps: [
        { branches: [{ condition: { leftHandSide: { instanceValue: true }, predicate: 'equals', rightHandSide: { enumMember: 'Owner' } },
          steps: [ended('owned')] }] }] }],
    });
    eq(evaluateCommand(model(), sharesLog, 'EndOwned', { customerId: 'u1' }).events.length, 3, 'value == Owner, for each share started');
    sandbox.renameMember('custom-type-definition', id, 'Role', 'member', 'Owner', 'Holder');
    eq(model()['command-definitions'].EndOwned.steps[0].steps[0].branches[0].condition.rightHandSide, { enumMember: 'Holder' }, 'the member follows');
  });

  check('a reject inside a loop aborts the whole command', () => {
    const { id, model } = openPortal();
    addDefinition('command-definition', id, 'EndUnlessLocked', {
      properties: [one('customerId', 'CustomerId'), one('locked', 'ContractId')], boundary: [],
      steps: [
        { name: 'CustomerWasDeleted', parameters: { customerId: param('customerId') } },
        { forEach: ['shareId'], in: activeShares(), steps: [
          { branches: [{ condition: { leftHandSide: shareContract(), predicate: 'equals', rightHandSide: param('locked') },
            steps: [{ reject: 'A share is locked' }] }], otherwise: [ended('locked')] },
        ] },
      ],
    });
    eq(sandbox.modelAdvisories(model()).filter((a) => a.name === 'EndUnlessLocked'), [], 'advisory-clean');
    const refused = evaluateCommand(model(), sharesLog, 'EndUnlessLocked', { customerId: 'u1', locked: 'k2' });
    eq([refused.outcome, refused.failedRule.rejection, refused.events], ['rejected', 'A share is locked', []], 'nothing published');
    const fine = evaluateCommand(model(), sharesLog, 'EndUnlessLocked', { customerId: 'u1', locked: 'k9' });
    eq(fine.events.length, 3, 'otherwise each share ends');
    eq(fine.arms, ['1/each/0/otherwise'], 'the arm taken, once');
  });

  check('the append condition holds the reads each element made; the static boundary shows them per element', () => {
    const { model } = openPortal();
    const port = (query) => sharesLog.filter((e) => query.some((item) =>
      item.types.includes(e.type) && item.tags.every((t) => tagsOfEvent(model(), e.type, e.data).includes(t))));
    const result = evaluateCommand(model(), port, 'DeleteCustomer', { customerId: 'u1' });
    eq(result.events.length, 3, 'decided through the port');
    eq(result.query.map((item) => item.tags.join(' ')).sort(),
      ['CustomerId:u1', 'ShareId:s2', 'ShareId:s3'], 'the customer, then each share the loop read');
    const items = sandbox.deriveDcb(model(), model()['command-definitions'].DeleteCustomer).items;
    eq(items.map((item) => [item.tags, item.fannedOut]),
      [[['CustomerId:{customerId}'], false], [['CustomerId:{customerId}'], false], [['ShareId:{each shareId}'], true]],
      'the existence read, the open read by its bound tag, and the contract per element');
    const reads = evaluateCommand(model(), sharesLog, 'DeleteCustomer', { customerId: 'u1' }).reads;
    eq(Object.keys(reads).filter((key) => /ShareContract/.test(key)).sort(),
      ['ShareContract(ShareId("s2"))', 'ShareContract(ShareId("s3"))'], 'the sandbox shows each read made');
  });

  check('a fan-out inside a fan-out is refused when stored', () => {
    const { id, model } = openPortal();
    let error = '';
    try {
      addDefinition('command-definition', id, 'Nested', {
        properties: [one('customerId', 'CustomerId')], boundary: [],
        steps: [{ forEach: ['shareId'], in: activeShares(), steps: [{ forEach: ['other'], in: activeShares(), steps: [ended()] }] }],
      });
    } catch (e) { error = e.message; }
    eq(/inside another/.test(error), true, error);
    eq(model()['command-definitions'].Nested, undefined, 'not stored');
  });

  check('a loop\'s names and source are checked', () => {
    const { id, model } = openPortal();
    const advised = (steps, properties = [one('customerId', 'CustomerId')]) => {
      updateDefinition('command-definition', id, 'MarkAllAsRead', { properties, boundary: [], steps });
      return sandbox.modelAdvisories(model()).filter((a) => a.name === 'MarkAllAsRead').map((a) => a.message).join('; ');
    };
    eq(/is not a list/.test(advised([{ forEach: ['x'], in: param('customerId'), steps: [] }])), true, 'a single value is no source');
    eq(/two names/.test(advised([{ forEach: ['a', 'b'], in: unread(), steps: [] }])), true, 'a list binds one name');
    eq(/leaves 1 tag open but names 2/.test(advised([{ forEach: ['a', 'b'], in: activeShares(), steps: [] }])), true, 'one per open tag');
    eq(/already names a payload property/.test(advised([{ forEach: ['customerId'], in: unread(), steps: [] }])), true, 'no shadowing');
    eq(/is declared CustomerId, but takes its value from "notificationId", which is NotificationId/.test(
      advised([{ forEach: ['notificationId'], in: unread(), steps: [{ name: 'CustomerWasDeleted', parameters: { customerId: param('notificationId') } }] }])),
    true, 'an emission inside is typed by the element');
    eq(/value.*only .*open read/.test(advised([{ forEach: ['entry'], in: unread(), steps: [{ name: 'CustomerWasDeleted', parameters: { customerId: { instanceValue: true } } }] }])),
      true, 'value only inside a loop over an open read');
  });

  check('a loop\'s emitting arms are owed scenarios, like a command\'s', () => {
    const { model } = openPortal();
    const owed = sandbox.commandSuccessesOwed(model()['command-definitions'].MarkNotificationsAsRead);
    eq(owed.map((o) => [o.arm, o.events]), [['0/each/0/0', ['NotificationWasMarkedAsRead']]], 'the one emitting arm');
    const plain = sandbox.commandSuccessesOwed(model()['command-definitions'].DeleteCustomer);
    eq(plain.map((o) => o.events), [['CustomerWasDeleted', 'ContractShareEnded']], 'a loop\'s emission is part of the one success');
    eq(sandbox.commandEmissions(model()['command-definitions'].DeleteCustomer).map((e) => e.name),
      ['CustomerWasDeleted', 'ContractShareEnded'], 'and among the command\'s emissions');
  });
}

// ---------------------------------------------------------------
// Time (11.0): `datetime` and `duration` are built-in types, `now` an
// ordinary parameter, and a datetime moves by a duration – in rules,
// emissions and derived projections. Numbers add and subtract in a
// rule too.
// ---------------------------------------------------------------
{
  const one = (name, propertyType, extra = {}) => ({ name, propertyType, isOptional: false, isList: false, ...extra });
  const param = (name) => ({ parameterName: name });
  const tag = (name, tagType) => ({ name, tagType });
  const minutes = (n) => ({ duration: `PT${n}M` });
  const capacity = { projection: 'CourseCapacity', tags: { courseId: param('courseId') } };
  const activeSeats = { collect: 'sum', read: { projection: 'Reservation', tags: { courseId: param('courseId'), reservationId: { open: true } }, field: 'seats' },
    where: { leftHandSide: { instanceValue: true, field: 'expiresAt' }, predicate: 'greaterThan', rightHandSide: param('now') } };
  const openTime = () => {
    const { id, model } = openBlank('Time');
    for (const type of ['CourseId', 'ReservationId', 'OptInToken']) {
      addDefinition('custom-type-definition', id, type, { schema: { type: 'string' }, isTag: true });
    }
    addDefinition('custom-type-definition', id, 'ReservationInfo', { properties: [one('seats', 'integer'), one('expiresAt', 'datetime')] });
    addTaggedEvent(id, 'CourseDefined', { properties: [one('courseId', 'CourseId'), one('capacity', 'integer')] });
    addTaggedEvent(id, 'SeatsWereReserved', { properties: [one('courseId', 'CourseId'), one('reservationId', 'ReservationId'),
      one('seats', 'integer'), one('expiresAt', 'datetime')] });
    addTaggedEvent(id, 'OptInIssued', { properties: [one('token', 'OptInToken'), one('issuedAt', 'datetime')] });
    addTaggedEvent(id, 'SignUpConfirmed', { properties: [one('token', 'OptInToken')] });
    addTaggedEvent(id, 'RetryWindowChanged', { properties: [one('courseId', 'CourseId'), one('window', 'duration')] });
    addDefinition('projection-definition', id, 'CourseCapacity', {
      tags: [tag('courseId', 'CourseId')], valueType: 'integer', isList: false, initialValue: 0,
      handlers: [{ event: 'CourseDefined', operation: 'set', value: { eventProperty: 'capacity' } }],
    });
    addDefinition('projection-definition', id, 'Reservation', {
      tags: [tag('courseId', 'CourseId'), tag('reservationId', 'ReservationId')], valueType: 'ReservationInfo', isList: false, initialValue: null,
      handlers: [{ event: 'SeatsWereReserved', operation: 'set',
        value: { record: { seats: { eventProperty: 'seats' }, expiresAt: { eventProperty: 'expiresAt' } } } }],
    });
    addDefinition('projection-definition', id, 'OptInIssuedAt', {
      tags: [tag('token', 'OptInToken')], valueType: 'datetime', isList: false, initialValue: null,
      handlers: [{ event: 'OptInIssued', operation: 'set', value: { eventProperty: 'issuedAt' } }],
    });
    addDefinition('projection-definition', id, 'OptInExpiresAt', {
      tags: [tag('token', 'OptInToken')], valueType: 'datetime', isList: false,
      derived: { leftHandSide: { projection: 'OptInIssuedAt', tags: { token: param('token') } }, operator: 'add', rightHandSide: { duration: 'PT24H' } },
    });
    addDefinition('command-definition', id, 'ReserveSeats', {
      properties: [one('courseId', 'CourseId'), one('reservationId', 'ReservationId'), one('seats', 'integer'), one('now', 'datetime')],
      boundary: [],
      steps: [
        { condition: { leftHandSide: { operator: 'subtract', leftHandSide: capacity, rightHandSide: activeSeats },
          predicate: 'greaterThanOrEquals', rightHandSide: param('seats') }, rejection: 'Not enough seats' },
        { name: 'SeatsWereReserved', parameters: { courseId: param('courseId'), reservationId: param('reservationId'), seats: param('seats'),
          expiresAt: { operator: 'add', leftHandSide: param('now'), rightHandSide: minutes(15) } } },
      ],
    });
    addDefinition('command-definition', id, 'ConfirmSignUp', {
      properties: [one('token', 'OptInToken'), one('now', 'datetime')], boundary: [],
      steps: [
        { condition: { leftHandSide: { operator: 'add', leftHandSide: { projection: 'OptInIssuedAt', tags: { token: param('token') } }, rightHandSide: { duration: 'PT24H' } },
          predicate: 'greaterThan', rightHandSide: param('now') }, rejection: 'Token expired' },
        { name: 'SignUpConfirmed', parameters: { token: param('token') } },
      ],
    });
    addDefinition('command-definition', id, 'ChangeRetryWindow', {
      properties: [one('courseId', 'CourseId'), one('window', 'duration'), one('from', 'datetime'), one('until', 'datetime')], boundary: [],
      steps: [
        { condition: { leftHandSide: param('from'), predicate: 'lessThan', rightHandSide: param('until') }, rejection: 'From is not before until' },
        { condition: { leftHandSide: param('window'), predicate: 'lessThanOrEquals', rightHandSide: { duration: 'PT168H' } }, rejection: 'Window too long' },
        { name: 'RetryWindowChanged', parameters: { courseId: param('courseId'), window: param('window') } },
      ],
    });
    addDefinition('command-definition', id, 'Allocate', {
      properties: [one('courseId', 'CourseId'), one('total', 'integer'), one('used', 'integer'), one('wanted', 'integer')], boundary: [],
      steps: [
        { condition: { leftHandSide: { operator: 'subtract', leftHandSide: param('total'), rightHandSide: param('used') },
          predicate: 'greaterThanOrEquals', rightHandSide: param('wanted') }, rejection: 'Too little left' },
        { name: 'CourseDefined', parameters: { courseId: param('courseId'), capacity: { operator: 'add', leftHandSide: param('total'), rightHandSide: 1 } } },
      ],
    });
    return { id, model };
  };
  const defined = (capacity) => ({ type: 'CourseDefined', data: { courseId: 'c1', capacity } });
  const reserved = (reservationId, seats, expiresAt) => ({ type: 'SeatsWereReserved', data: { courseId: 'c1', reservationId, seats, expiresAt } });
  const window = (args) => ({ courseId: 'c1', window: 'PT1H', from: '2026-01-01T10:00:00Z', until: '2026-01-01T11:00:00Z', ...args });
  const evaluationError = (run) => {
    try { run(); } catch (error) {
      if (error.name !== 'EvaluationError') throw error;
      return error.message;
    }
    return null;
  };

  check('a model using datetime, duration and arithmetic is advisory-clean', () => {
    const { model } = openTime();
    eq(advisedOtherwise(model()), [], 'advisory-clean');
  });

  check('datetimes compare as instants, whatever their offsets', () => {
    const { model } = openTime();
    const run = (from, until) => evaluateCommand(model(), [], 'ChangeRetryWindow', window({ from, until })).outcome;
    eq(run('2026-01-01T11:30:00+02:00', '2026-01-01T10:00:00Z'), 'published', '11:30+02:00 is 09:30Z, before 10:00Z');
    eq(run('2026-01-01T10:00:00Z', '2026-01-01T11:30:00+02:00'), 'rejected', 'and 10:00Z is not before 09:30Z');
    eq(run('2026-01-01T12:00:00+02:00', '2026-01-01T10:00:00Z'), 'rejected', 'one instant is not before itself');
  });

  check('now + 15m is emitted in UTC', () => {
    const { model } = openTime();
    const result = evaluateCommand(model(), [defined(10)], 'ReserveSeats',
      { courseId: 'c1', reservationId: 'r1', seats: 2, now: '2026-01-01T10:00:00+02:00' });
    eq(result.outcome, 'published', 'published');
    eq(result.events[0].data.expiresAt, '2026-01-01T08:15:00Z', 'fifteen minutes on, written in UTC');
  });

  check('a rule over a stored datetime plus 24h holds before it and refuses after', () => {
    const { model } = openTime();
    const log = [{ type: 'OptInIssued', data: { token: 't1', issuedAt: '2026-01-01T10:00:00+01:00' } }];
    const confirm = (now) => evaluateCommand(model(), log, 'ConfirmSignUp', { token: 't1', now });
    eq(confirm('2026-01-02T08:59:59Z').outcome, 'published', 'a second before the day is up');
    const late = confirm('2026-01-02T09:00:00Z');
    eq([late.outcome, late.failedRule.rejection], ['rejected', 'Token expired'], 'refused once 24h are up');
    eq(foldProjection(model(), log, 'OptInExpiresAt', { tags: { token: 't1' } }), '2026-01-02T09:00:00Z',
      'a derived projection moves a datetime by a duration');
  });

  check('a sum over an open read keeps the instances its where holds for, against now', () => {
    const { model } = openTime();
    const log = [defined(10), reserved('r1', 5, '2026-01-01T10:15:00Z'), reserved('r2', 3, '2026-01-01T12:30:00+02:00')];
    const reserve = (seats, now) => evaluateCommand(model(), log, 'ReserveSeats', { courseId: 'c1', reservationId: 'r3', seats, now });
    eq(reserve(2, '2026-01-01T10:00:00Z').outcome, 'published', 'both reservations hold: 2 seats free');
    eq(reserve(3, '2026-01-01T10:00:00Z').failedRule.rejection, 'Not enough seats', 'not 3');
    eq(reserve(7, '2026-01-01T10:20:00Z').outcome, 'published', 'r1 expired: 7 free');
    eq(reserve(8, '2026-01-01T10:20:00Z').outcome, 'rejected', 'not 8');
    eq(reserve(10, '2026-01-01T10:30:00Z').outcome, 'published', 'r2 expires at 10:30Z: all free');
    const boundary = sandbox.deriveDcb(model(), model()['command-definitions'].ReserveSeats).items.map((item) => item.types.join()).sort();
    eq(boundary, ['CourseDefined', 'SeatsWereReserved'], 'both sides of the subtraction are in the boundary');
  });

  check('7d is 168h, and a duration is a parameter and an event field', () => {
    const { model } = openTime();
    const change = (w) => evaluateCommand(model(), [], 'ChangeRetryWindow', window({ window: w }));
    const week = change('P7D');
    eq([week.outcome, week.events[0].data.window], ['published', 'P7D'], '7d is no longer than 168h, and emitted as given');
    eq(change('P7DT1S').failedRule.rejection, 'Window too long', 'a second more is');
    eq(change('PT90M').outcome, 'published', '90m');
    eq(sandbox.durationFromLiteral('7d').value, 'P7D', 'the literal 7d');
    eq(sandbox.durationSeconds('P7D'), sandbox.durationSeconds('PT168H'), 'a day is exactly 24 hours');
    eq(sandbox.durationFromLiteral('1h30m').value, 'PT1H30M', 'combined units');
    eq(sandbox.durationLiteralText('PT1H30M'), '1h30m', 'and back');
  });

  check('a datetime without an offset is an error where it is given, and an advisory where it is written', () => {
    const { id, model } = openTime();
    const message = evaluationError(() => evaluateCommand(model(), [], 'ChangeRetryWindow', window({ from: '2026-01-01T10:00:00' })));
    eq(/from: .*has no offset/.test(message || ''), true, 'a command given one errors');
    eq(/window: .*no duration/.test(evaluationError(() => evaluateCommand(model(), [], 'ChangeRetryWindow', window({ window: '15m' }))) || ''),
      true, 'and a duration that is none');
    const scenario = { command: 'ConfirmSignUp', given: [{ event: 'OptInIssued', data: { token: 't1', issuedAt: '2026-01-01T10:00:00' } }],
      when: { arguments: { token: 't1', now: '2026-01-01T10:00:00Z' } }, then: null };
    const run = runScenario(model(), scenario);
    eq([run.status, /Given step 1 \("OptInIssued"\) carries issuedAt: .*has no offset/.test(run.reason)], ['broken', true], 'a scenario given one is broken');
    const projection = runProjectionScenario(model(), { projection: 'OptInIssuedAt', tags: { token: { tagType: 'OptInToken', tagValue: 't1' } },
      given: scenario.given, then: null });
    eq(projection.status, 'broken', 'a projection scenario too');
  });

  check('number arithmetic in a rule and in an emission', () => {
    const { model } = openTime();
    const run = (total, used, wanted) => evaluateCommand(model(), [], 'Allocate', { courseId: 'c1', total, used, wanted });
    eq(run(10, 3, 7).outcome, 'published', '10 - 3 >= 7');
    eq(run(10, 3, 8).failedRule.rejection, 'Too little left', 'not >= 8');
    eq(run(10, 3, 7).events[0].data.capacity, 11, 'a + 1 emitted');
  });

  check('time and arithmetic are type-checked', () => {
    const { id, model } = openTime();
    const advised = (steps, properties) => {
      updateDefinition('command-definition', id, 'Allocate', { properties: properties || [one('courseId', 'CourseId'), one('total', 'integer'),
        one('used', 'integer'), one('now', 'datetime'), one('wait', 'duration')], boundary: [], steps: [...steps,
        { name: 'CourseDefined', parameters: { courseId: param('courseId'), capacity: 1 } }] });
      return sandbox.modelAdvisories(model()).filter((a) => a.name === 'Allocate').map((a) => a.message).join('; ');
    };
    const rule = (leftHandSide, predicate, rightHandSide) => ({ condition: { leftHandSide, predicate, rightHandSide }, rejection: 'No' });
    const sum = (operator, l, r) => ({ operator, leftHandSide: l, rightHandSide: r });
    eq(advised([rule(sum('add', param('now'), param('wait')), 'greaterThan', param('now'))]), '', 'now + w > now');
    eq(/datetime plus a datetime means nothing/.test(advised([rule(sum('add', param('now'), param('now')), 'greaterThan', param('now'))])), true, 'two datetimes');
    eq(/integer minus a duration/.test(advised([rule(sum('subtract', param('total'), param('wait')), 'greaterThan', 1)])), true, 'a number and a duration');
    eq(/compares a datetime with a duration/.test(advised([rule(param('now'), 'lessThan', param('wait'))])), true, 'a datetime against a duration');
    eq(/has no offset/.test(advised([rule(param('now'), 'lessThan', '2026-01-01T10:00:00')])), true, 'a literal without an offset');
    eq(advised([rule(param('now'), 'lessThan', '2026-01-01T10:00:00+02:00')]), '', 'one with an offset');
    eq(/adds \(\+\) and subtracts/.test(advised([rule(sum('multiply', param('total'), param('used')), 'greaterThan', 1)])), true, 'no multiply in a command');
    updateDefinition('command-definition', id, 'Allocate', { properties: [one('courseId', 'CourseId'), one('now', 'datetime')], boundary: [],
      steps: [{ name: 'CourseDefined', parameters: { courseId: param('courseId'), capacity: sum('add', param('now'), minutes(1)) } }] });
    eq(sandbox.modelAdvisories(model()).filter((a) => a.name === 'Allocate').map((a) => a.message).join('; '),
      '"CourseDefined.capacity" is declared integer, but takes its value from "now + 1m", which is datetime.', 'an emission is typed by what it computes');
    updateDefinition('projection-definition', id, 'OptInExpiresAt', { tags: [tag('token', 'OptInToken')], valueType: 'integer', isList: false,
      derived: { leftHandSide: { projection: 'OptInIssuedAt', tags: { token: param('token') } }, operator: 'add', rightHandSide: { duration: 'PT24H' } } });
    eq(/computes a datetime, but holds an integer – declare it a datetime/.test(
      sandbox.modelAdvisories(model()).filter((a) => a.name === 'OptInExpiresAt').map((a) => a.message).join()), true, 'a derived datetime is declared one');
    updateDefinition('projection-definition', id, 'OptInIssuedAt', { tags: [tag('token', 'OptInToken')], valueType: 'datetime', isList: false,
      initialValue: '2026-01-01T10:00:00', handlers: [] });
    eq(/has no offset/.test(sandbox.modelAdvisories(model()).filter((a) => a.name === 'OptInIssuedAt').map((a) => a.message).join()), true,
      'an initial datetime without an offset');
  });

  check('a time\'s value schema states its format', () => {
    const { model } = openTime();
    const schema = sandbox.eventPayloadSchema(model(), 'SeatsWereReserved');
    eq([schema.properties.expiresAt.type, schema.properties.expiresAt.format], ['string', 'date-time'], 'a datetime');
    const window = sandbox.eventPayloadSchema(model(), 'RetryWindowChanged').properties.window;
    eq([window.type, window.format], ['string', 'duration'], 'a duration');
    eq(new RegExp(window.pattern).test('PT15M') && !new RegExp(window.pattern).test('P1M'), true, 'no months');
    eq(new RegExp(schema.properties.expiresAt.pattern).test('2026-01-01T10:00:00Z')
      && !new RegExp(schema.properties.expiresAt.pattern).test('2026-01-01T10:00:00'), true, 'an offset required');
  });

  check('durations add up, never below zero, and a where or a handler compares a time with its kind', () => {
    const { id, model } = openTime();
    eq(sandbox.evArithmetic('add', 'PT23H', 'PT1H', 'x'), 'P1D', 'in the largest units');
    eq(sandbox.evArithmetic('subtract', '2026-03-01T00:00:00Z', 'P1D', 'x'), '2026-02-28T00:00:00Z', 'a datetime back a day');
    eq(sandbox.evArithmetic('max', '2026-01-01T11:30:00+02:00', '2026-01-01T10:00:00Z', 'x'), '2026-01-01T10:00:00Z', 'max by instant');
    let message = null;
    try { sandbox.evArithmetic('subtract', 'PT15M', 'PT1H', '"a - b"'); } catch (error) { message = error.message; }
    eq(/never below zero/.test(message || ''), true, 'a negative duration is an error');
    const where = { ...activeSeats, where: { leftHandSide: { instanceValue: true, field: 'expiresAt' }, predicate: 'greaterThan', rightHandSide: '2026-01-01T10:00:00' } };
    updateDefinition('projection-definition', id, 'OptInExpiresAt', { tags: [tag('courseId', 'CourseId')], valueType: 'integer', isList: false, derived: { leftHandSide: where } });
    eq(/has no offset/.test(sandbox.modelAdvisories(model()).filter((a) => a.name === 'OptInExpiresAt').map((a) => a.message).join()), true, 'a where\'s literal');
    addDefinition('projection-definition', id, 'LongWindows', {
      tags: [tag('courseId', 'CourseId')], valueType: 'integer', isList: false, initialValue: 0,
      handlers: [{ event: 'RetryWindowChanged', steps: [{ branches: [{ condition: { leftHandSide: { eventProperty: 'window' }, predicate: 'equals', rightHandSide: { duration: 'P7D' } },
        operation: 'increment', value: 1 }] }] }],
    });
    eq(sandbox.modelAdvisories(model()).filter((a) => a.name === 'LongWindows'), [], 'a handler compares a duration with one');
    const log = [{ type: 'RetryWindowChanged', data: { courseId: 'c1', window: 'PT168H' } }, { type: 'RetryWindowChanged', data: { courseId: 'c1', window: 'PT1H' } }];
    eq(foldProjection(model(), log, 'LongWindows', { tags: { courseId: 'c1' } }), 1, '168h is 7d');
  });

  check('renaming now follows it into arithmetic', () => {
    const { id, model } = openTime();
    sandbox.renameMember('command-definition', id, 'ConfirmSignUp', 'property', 'now', 'at');
    const rule = sandbox.commandRules(model()['command-definitions'].ConfirmSignUp)[0];
    eq(rule.condition.rightHandSide, param('at'), 'the compared side');
    sandbox.renameMember('command-definition', id, 'ReserveSeats', 'property', 'now', 'at');
    const emission = sandbox.commandEmissions(model()['command-definitions'].ReserveSeats)[0];
    eq(emission.parameters.expiresAt.leftHandSide, param('at'), 'inside the arithmetic');
    eq(advisedOtherwise(model()), [], 'still advisory-clean');
  });
}

finish();
