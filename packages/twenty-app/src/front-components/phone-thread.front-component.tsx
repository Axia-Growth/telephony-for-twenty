import { defineFrontComponent } from 'twenty-sdk/define';
import { useColorScheme, useRecordId } from 'twenty-sdk/front-component';

import { PHONE_THREAD_FRONT_COMPONENT_UID } from 'src/constants/universal-identifiers';
import { PhoneThreadView } from 'src/shared/phone-thread-view';

// Body of the Person "Phone" tab.
const PhoneThread = () => <PhoneThreadView personId={useRecordId()} isDark={useColorScheme() === 'dark'} />;

export default defineFrontComponent({
  universalIdentifier: PHONE_THREAD_FRONT_COMPONENT_UID,
  name: 'Phone',
  description: 'Calls and texts with this person, newest first, with a composer and a Call button.',
  component: PhoneThread,
});
