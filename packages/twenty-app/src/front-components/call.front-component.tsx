import { defineFrontComponent } from 'twenty-sdk/define';
import { useColorScheme, useRecordId } from 'twenty-sdk/front-component';

import { CALL_FRONT_COMPONENT_UID } from 'src/constants/universal-identifiers';
import { DialerPanel } from 'src/shared/dialer-panel';

// Side panel opened by the "Call" button on a Person record.
const Call = () => <DialerPanel personId={useRecordId()} isDark={useColorScheme() === 'dark'} />;

export default defineFrontComponent({
  universalIdentifier: CALL_FRONT_COMPONENT_UID,
  name: 'Call',
  description: 'Browser dialer for the selected person, served by your companion.',
  component: Call,
});
