import { InfoPage } from '../info-pages';

export default function DocumentationPage() {
  return <InfoPage {...{
    eyebrow: 'Documentation',
    title: 'Meet. Connect. Remember.',
    description: 'A practical guide to starting meetings, using room tools, and finding recordings and AI meeting notes.',
    ctaHref: '/help-center',
    ctaLabel: 'Visit the Help Center',
    sections: [
      {
        title: 'Getting started',
        body: 'Sign in or create an account, then open the Meetings workspace.',
        items: [
          'Use a modern browser such as Chrome, Edge, Firefox, or Safari.',
          'Allow camera and microphone access when you want to speak on video.',
          'Use a stable internet connection.',
          'Check the Pricing page for current plans and feature availability.'
        ]
      },
      {
        title: 'Start, create, or join a meeting',
        body: 'Open /meetings to manage your meetings.',
        items: [
          'Select Start meeting to open an instant room.',
          'Select Create meeting to give the room a title and optional agenda, then select Create room.',
          'Select Join meeting and enter a room code or paste a complete invite link.',
          'Use a recent meeting card to reopen a room or copy its invite link.'
        ]
      },
      {
        title: 'In the meeting room',
        body: 'Room controls are in the meeting toolbar. The controls available to you can depend on your role and plan.',
        items: [
          'Copy link copies the invite link for the room.',
          'Record in the meeting toolbar starts or stops server recording. Only the host can control recording.',
          'Share video in the meeting toolbar opens the playlist panel. Paste one or more YouTube or direct video links at once, then play, reorder, and move through them in the meeting.',
          'Use More actions in the meeting for Share audio, background blur, and virtual backgrounds.',
          'Use Upload File at the top of the room or in Share File. PDF and PPTX files appear in the shared-files list. Only the host can prepare and present PowerPoint slides in OmniEdit; participants can view the active presentation.',
          'Audio and video play on the meeting stage. PDFs and slides show one page at a time; the presenter uses page thumbnails or Previous and Next to change the page for everyone.',
          'Use Share screen for PDFs, slides, and images. Use the meeting layout control to keep participant thumbnails beside the content.',
          'The meeting’s picture-in-picture control keeps a small meeting window visible while you work, when your browser and meeting server support it.',
          'Participants opens participant management and breakout rooms for moderators when supported by the server.',
          'Whiteboard in the top navigation opens the shared Excalidraw board.',
          'Jitsi native whiteboards and shared documents appear in the meeting menu when their server services are configured.',
          'Files opens the file sharing panel; access may require an active plan.',
          'Use Subtitles in the room navigation to transcribe your microphone. Free accounts get 10 minutes of subtitle time per meeting. The countdown pauses when subtitles are off and resumes when you turn them back on.'
        ]
      },
      {
        title: 'Recordings',
        body: 'Open /meetings/recordings to find recordings available to your account.',
        items: [
          'A recording appears after the host records and ends the meeting and processing finishes.',
          'Select Watch or Download when a recording is ready.',
          'Hosts can share a recording with the meeting group or delete their recording.',
          'A recording that is processing, expired, or deleted may not be available to watch.'
        ]
      },
      {
        title: 'AI meeting notes',
        body: 'Open /meetings/notes to review notes from processed meetings.',
        items: [
          'Notes can include a summary, key points, decisions, action items, and transcript lines.',
          'Processing starts after the meeting and may take a few minutes.',
          'Open Transcripts in Meetings to search, filter by speaker, or download the saved conversation. Final captions save automatically. After the host leaves or ends the meeting, they can open the meeting summary or share the transcript with signed-in participants.',
          'Review AI-generated notes for accuracy before sharing them.'
        ]
      },
      {
        title: 'Get better meeting notes',
        body: 'Clear audio helps produce a more useful transcript and summary.',
        items: [
          'Use a good microphone and reduce background noise.',
          'Speak one at a time where possible.',
          'Say decisions and next steps clearly.',
          'Tell participants when a meeting is being recorded or transcribed.'
        ]
      },
      {
        title: 'Privacy and access',
        body: 'Meeting rooms use invite links and account access controls.',
        items: [
          'Share invite links only with intended participants.',
          'Sign in with the account that has access to the meeting.',
          'Meeting controls and saved content may vary by role and plan.'
        ]
      },
      {
        title: 'Troubleshooting',
        body: 'If you have trouble joining or using meeting tools, try these steps.',
        items: [
          'Check that the invite link is complete and that you are signed in to the right account.',
          'Check browser camera and microphone permissions and select the right devices.',
          'If others cannot hear you, check that your microphone is not muted.',
          'For choppy audio or video, use a stronger connection or turn off your video.',
          'If notes or a recording are missing, wait for processing to finish and check again.'
        ]
      },
      {
        title: 'Support',
        body: 'Visit the Help Center or contact gmnnetwork@gmail.com. Melanam is a product of Global Development Networks Ltd.'
      }
    ]
  }} />;
}
