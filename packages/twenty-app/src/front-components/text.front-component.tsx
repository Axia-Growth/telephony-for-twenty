import { defineFrontComponent } from 'twenty-sdk/define';
import { useColorScheme, useRecordId } from 'twenty-sdk/front-component';

import { TEXT_FRONT_COMPONENT_UID } from 'src/constants/universal-identifiers';
import { TextComposer } from 'src/shared/text-composer';
import { Notice } from 'src/shared/ui';
import { usePerson } from 'src/shared/use-person';
import { usePrecheck } from 'src/shared/use-precheck';

// Side panel opened by the "Text" button on a Person record.
const Text = () => {
  const personId = useRecordId();
  const isDark = useColorScheme() === 'dark';
  const person = usePerson(personId);
  const check = usePrecheck(personId, 'sms');
  if (person.kind === 'loading') return <Notice tone="info" isDark={isDark}>Loading…</Notice>;
  if (person.kind === 'error') return <Notice tone="error" isDark={isDark}>{person.message}</Notice>;
  return (
    <TextComposer
      personId={personId}
      to={person.person?.phone ?? null}
      isDark={isDark}
      disabledReason={check.kind === 'blocked' ? check.message : null}
    />
  );
};

export default defineFrontComponent({
  universalIdentifier: TEXT_FRONT_COMPONENT_UID,
  name: 'Text',
  description: 'Send a text to the selected person from your line.',
  component: Text,
});
